import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { QuotationsService } from './quotations.service';
import { QuotationsController } from './quotations.controller';
import { QuotationPdfRenderer } from './pdf/quotation-pdf.renderer';
import { QuotationCreateService } from './services/quotation-create.service';
import { QuotationPdfService } from './services/quotation-pdf.service';
import { QuotationRecordsService } from './services/quotation-records.service';

@Module({
  imports: [
    // Public PDF endpoint: per-IP flood guard (see @Throttle on POST /pdf).
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 600_000, limit: 30 }],
    }),
  ],
  controllers: [QuotationsController],
  providers: [
    QuotationsService,
    QuotationPdfRenderer,
    QuotationCreateService,
    QuotationRecordsService,
    QuotationPdfService,
  ],
})
export class QuotationsModule {}
