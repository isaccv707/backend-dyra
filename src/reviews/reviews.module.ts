import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ReviewsService } from './reviews.service';
import { ReviewsController } from './reviews.controller';

@Module({
  imports: [
    // Public form: per-IP flood guard (see @Throttle on POST).
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 600_000, limit: 5 }],
    }),
  ],
  controllers: [ReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
