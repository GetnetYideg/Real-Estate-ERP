import { ApiProperty } from '@nestjs/swagger';
import { UserStatus } from '@prisma/client';
import { IsIn } from 'class-validator';

export class UpdateUserStatusDto {
  @ApiProperty({ enum: [UserStatus.ACTIVE, UserStatus.DISABLED], example: UserStatus.DISABLED })
  @IsIn([UserStatus.ACTIVE, UserStatus.DISABLED])
  status!: typeof UserStatus.ACTIVE | typeof UserStatus.DISABLED;
}
