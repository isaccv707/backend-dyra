import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { handleDatabaseErrors } from 'src/common/handle-db-errors';
import { BranchScopedUser } from 'src/common/utils/branch-access.util';
import { VEHICLE_SAFEGUARD_INCLUDE } from '../constants/vehicle-safeguard-query.const';
import { SignVehicleSafeguardDto } from '../dto/sign-vehicle-safeguard.dto';
import { VehicleSafeguardRecordsService } from './vehicle-safeguard-records.service';

/** Signing a vehicle safeguard and its scanned signed document (Cloudinary). */
@Injectable()
export class VehicleSafeguardSignatureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly records: VehicleSafeguardRecordsService,
  ) {}

  async sign(
    id: string,
    dto: SignVehicleSafeguardDto,
    user: BranchScopedUser & { id: string },
  ) {
    const safeguard = await this.records.findOne(id, user);

    if (safeguard.supersededAt) {
      throw new BadRequestException(
        'No se puede firmar una versión histórica del resguardo',
      );
    }

    if (
      dto.signedDocumentPublicId &&
      !this.ownsDocument(id, dto.signedDocumentPublicId)
    ) {
      throw new BadRequestException(
        'El documento firmado no corresponde a este resguardo',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const signed = await tx.vehicleSafeguard.update({
          where: { id },
          data: {
            signedAt: new Date(),
            signedByUserId: user.id,
            signedDocumentPublicId: dto.signedDocumentPublicId ?? null,
          },
          include: VEHICLE_SAFEGUARD_INCLUDE,
        });

        await tx.employee.update({
          where: { id: safeguard.employeeId },
          data: { hasSignedVehicleResponsibility: true },
        });

        return signed;
      });
    } catch (error) {
      handleDatabaseErrors(error, 'VehicleSafeguard');
    }
  }

  async getSignedDocumentUrl(id: string, user: BranchScopedUser) {
    const safeguard = await this.records.findOne(id, user);

    if (
      !safeguard.signedDocumentPublicId ||
      !this.ownsDocument(safeguard.id, safeguard.signedDocumentPublicId)
    ) {
      throw new NotFoundException(
        'Este resguardo no tiene un documento firmado adjunto',
      );
    }

    return this.cloudinaryService.getSignedDownloadUrl(
      safeguard.signedDocumentPublicId,
    );
  }

  async createUploadSignature(id: string, user: BranchScopedUser) {
    const safeguard = await this.records.findOne(id, user);

    if (safeguard.supersededAt) {
      throw new BadRequestException(
        'No se puede adjuntar un documento a una versión histórica del resguardo',
      );
    }

    const publicId = `safeguards/vehicle-${safeguard.id}-${Date.now()}`;
    return this.cloudinaryService.generateSignedUploadParams(publicId);
  }

  /**
   * The public_id must be the one createUploadSignature issued for THIS
   * safeguard; otherwise a user could attach (and then download through a
   * signed URL) another branch's private document.
   */
  private ownsDocument(id: string, publicId: string) {
    return publicId.startsWith(`safeguards/vehicle-${id}-`);
  }
}
