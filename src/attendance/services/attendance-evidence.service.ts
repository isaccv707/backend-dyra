import { randomUUID } from 'crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma/prisma.service';
import type { RequestUser } from 'src/auth/interfaces/request-user.interface';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { assertBranchAccess } from 'src/common/utils/branch-access.util';
import { ATTENDANCE_PHOTO_FOLDER } from '../attendance.constants';
import { ownsAttendancePhoto } from './attendance-punch.service';

/** Punch selfies: private Cloudinary images under `attendance/<userId>/`. */
@Injectable()
export class AttendanceEvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  /** Signature to upload one selfie; the public_id is chosen here. */
  createPhotoSignature(user: RequestUser) {
    return this.cloudinary.generateSignedPrivateImageUploadParams(
      `${ATTENDANCE_PHOTO_FOLDER}/${user.id}/${randomUUID()}`,
    );
  }

  /** Short-lived URL of a punch selfie (branch-scoped). */
  async getPhotoUrl(recordId: string, actor: RequestUser) {
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id: recordId },
      select: { userId: true, branchId: true, photoPublicId: true },
    });
    if (!record) throw new NotFoundException('Checada no encontrada');
    assertBranchAccess(actor, record.branchId);
    if (
      !record.photoPublicId ||
      !ownsAttendancePhoto(record.userId, record.photoPublicId)
    ) {
      throw new NotFoundException('La checada no tiene foto');
    }
    return this.cloudinary.getSignedImageUrl(record.photoPublicId);
  }
}
