import { ConflictException } from '@nestjs/common';
import type { Request } from '@prisma/client';

/** A planned-leave segment is decided, edited and cancelled through its plan only. */
export function assertNotPlanSegment(request: Pick<Request, 'planId'>): void {
  if (request.planId) {
    throw new ConflictException(
      'This day is part of a planned leave: edit or decide the whole plan instead',
    );
  }
}
