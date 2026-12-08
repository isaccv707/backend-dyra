import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateBannerDto } from './dto/create-banner.dto';
import { UpdateBannerDto } from './dto/update-banner.dto';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { BannerPlacement, Prisma } from '@prisma/client';
import {
  assertBranchAccess,
  BranchScopedUser,
} from 'src/common/utils/branch-access.util';

@Injectable()
export class BannersService {
  constructor(private readonly prisma: PrismaService) {}

  async findOne(id: string) {
    const banner = await this.prisma.banner.findUnique({
      where: { id },
      include: { branch: true },
    });

    if (!banner) throw new NotFoundException(`Banner with id ${id} not found`);

    return banner;
  }

  findAll(branchId?: string) {
    return this.prisma.banner.findMany({
      where: { ...(branchId && { branchId }) },
      include: { branch: true },
      orderBy: { order: 'asc' },
    });
  }

  async findActiveBanners(placement: BannerPlacement, branchId: string) {
    if (!branchId) {
      throw new BadRequestException('branchId is required');
    }

    const now = new Date();

    return this.prisma.banner.findMany({
      where: {
        isActive: true,
        placement,
        branchId,
        AND: [
          {
            OR: [{ startAt: null }, { startAt: { lte: now } }],
          },
          {
            OR: [{ endAt: null }, { endAt: { gte: now } }],
          },
        ],
      },
      orderBy: {
        order: 'asc',
      },
    });
  }

  async create(dto: CreateBannerDto, user: BranchScopedUser) {
    const { branchId, ...rest } = dto;
    assertBranchAccess(user, branchId);
    const placement = rest.placement ?? BannerPlacement.HOME;
    const order = rest.order ?? 0;
    const isActive = rest.isActive ?? true;
    const startAt = this.parseDate(rest.startAt, 'startAt');
    const endAt = this.parseDate(rest.endAt, 'endAt');
    this.assertPrices(rest.promoPrice, rest.regularPrice);

    if (startAt && endAt && startAt >= endAt) {
      throw new BadRequestException('startAt must be before endAt');
    }

    const imageUrl = rest.imageUrl.trim();
    const mobileImageUrl = rest.mobileImageUrl?.trim();

    const existingBanner = await this.prisma.banner.findFirst({
      where: {
        imageUrl,
        mobileImageUrl,
        placement,
        branchId,
      },
    });

    if (existingBanner) {
      throw new ConflictException(
        'A banner with this configuration already exists',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.banner.updateMany({
        where: { branchId, placement, order: { gte: order } },
        data: { order: { increment: 1 } },
      });

      return tx.banner.create({
        data: {
          placement,
          imageUrl,
          mobileImageUrl,
          order,
          isActive,
          startAt,
          endAt,
          ...this.textData(rest),
          branch: { connect: { id: branchId } },
        },
        include: { branch: true },
      });
    });
  }

  async update(id: string, dto: UpdateBannerDto, user: BranchScopedUser) {
    const currentBanner = await this.findOne(id);
    assertBranchAccess(user, currentBanner.branchId);
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const {
      order: newOrder,
      placement: newPlacement,
      branchId: newBranchId,
      startAt: rawStartAt,
      endAt: rawEndAt,
      title,
      description,
      altText,
      linkUrl,
      ctaLabel,
      promoPrice,
      regularPrice,
      ...rest
    } = dto;
    this.assertPrices(
      promoPrice === undefined
        ? currentBanner.promoPrice?.toNumber()
        : promoPrice,
      regularPrice === undefined
        ? currentBanner.regularPrice?.toNumber()
        : regularPrice,
    );

    // undefined = keep current value, null = clear it.
    const startAt =
      rawStartAt === undefined
        ? undefined
        : this.parseDate(rawStartAt, 'startAt');
    const endAt =
      rawEndAt === undefined ? undefined : this.parseDate(rawEndAt, 'endAt');
    const effectiveStart =
      startAt === undefined ? currentBanner.startAt : startAt;
    const effectiveEnd = endAt === undefined ? currentBanner.endAt : endAt;

    if (effectiveStart && effectiveEnd && effectiveStart >= effectiveEnd) {
      throw new BadRequestException('startAt must be before endAt');
    }

    const oldOrder = currentBanner.order;
    const oldPlacement = currentBanner.placement;
    const oldBranchId = currentBanner.branchId;
    const targetPlacement = newPlacement ?? oldPlacement;
    const targetBranchId = newBranchId ?? oldBranchId;
    const movingQueue =
      targetBranchId !== oldBranchId || targetPlacement !== oldPlacement;

    return this.prisma.$transaction(async (tx) => {
      if (newOrder !== undefined && (newOrder !== oldOrder || movingQueue)) {
        if (newOrder < 0)
          throw new BadRequestException('Order cannot be less than 0');

        if (!movingQueue) {
          if (newOrder > oldOrder) {
            await tx.banner.updateMany({
              where: {
                branchId: oldBranchId,
                placement: oldPlacement,
                order: { gt: oldOrder, lte: newOrder },
              },
              data: { order: { decrement: 1 } },
            });
          } else if (newOrder < oldOrder) {
            await tx.banner.updateMany({
              where: {
                branchId: oldBranchId,
                placement: oldPlacement,
                order: { gte: newOrder, lt: oldOrder },
              },
              data: { order: { increment: 1 } },
            });
          }
        } else {
          await tx.banner.updateMany({
            where: {
              branchId: oldBranchId,
              placement: oldPlacement,
              order: { gt: oldOrder },
            },
            data: { order: { decrement: 1 } },
          });
          await tx.banner.updateMany({
            where: {
              branchId: targetBranchId,
              placement: targetPlacement,
              order: { gte: newOrder },
            },
            data: { order: { increment: 1 } },
          });
        }
      } else if (movingQueue) {
        await tx.banner.updateMany({
          where: {
            branchId: oldBranchId,
            placement: oldPlacement,
            order: { gt: oldOrder },
          },
          data: { order: { decrement: 1 } },
        });
        await tx.banner.updateMany({
          where: {
            branchId: targetBranchId,
            placement: targetPlacement,
            order: { gte: oldOrder },
          },
          data: { order: { increment: 1 } },
        });
      }

      return tx.banner.update({
        where: { id },
        data: {
          ...rest,
          ...this.textData({
            title,
            description,
            altText,
            linkUrl,
            ctaLabel,
            promoPrice,
            regularPrice,
          }),
          ...(startAt !== undefined && { startAt }),
          ...(endAt !== undefined && { endAt }),
          ...(newOrder !== undefined && { order: newOrder }),
          ...(newPlacement !== undefined && { placement: newPlacement }),
          ...(newBranchId && { branch: { connect: { id: newBranchId } } }),
        },
        include: { branch: true },
      });
    });
  }

  /**
   * Text and price fields: undefined = keep, null or blank = clear.
   * Strings are trimmed so the site never renders stray whitespace.
   */
  private textData(
    dto: Pick<
      UpdateBannerDto,
      | 'title'
      | 'description'
      | 'altText'
      | 'linkUrl'
      | 'ctaLabel'
      | 'promoPrice'
      | 'regularPrice'
    >,
  ) {
    const text = (value: string | null | undefined) =>
      value === undefined ? undefined : value?.trim() || null;
    const price = (value: number | null | undefined) =>
      value === undefined
        ? undefined
        : value === null
          ? null
          : new Prisma.Decimal(value);

    return {
      title: text(dto.title),
      description: text(dto.description),
      altText: text(dto.altText),
      linkUrl: text(dto.linkUrl),
      ctaLabel: text(dto.ctaLabel),
      promoPrice: price(dto.promoPrice),
      regularPrice: price(dto.regularPrice),
    };
  }

  /** A struck-through price only makes sense above the promotional one. */
  private assertPrices(
    promoPrice: number | null | undefined,
    regularPrice: number | null | undefined,
  ) {
    if (
      promoPrice != null &&
      regularPrice != null &&
      regularPrice <= promoPrice
    ) {
      throw new BadRequestException(
        'El precio normal debe ser mayor que el precio de promoción.',
      );
    }
  }

  private parseDate(
    value: string | null | undefined,
    field: 'startAt' | 'endAt',
  ): Date | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${field} date`);
    }
    return date;
  }

  async remove(id: string, user: BranchScopedUser) {
    const banner = await this.findOne(id);
    assertBranchAccess(user, banner.branchId);

    return this.prisma.$transaction(async (tx) => {
      await tx.banner.delete({ where: { id } });

      await tx.banner.updateMany({
        where: {
          branchId: banner.branchId,
          placement: banner.placement,
          order: { gt: banner.order },
        },
        data: { order: { decrement: 1 } },
      });

      return { deleted: true };
    });
  }
}
