import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { Public } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { ActivateAccountDto } from './dto/activate-account.dto';
import { AuthService } from './auth.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('activate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate an invited account using a single-use token and password' })
  @ApiResponse({ status: 200, description: 'Account activated' })
  @ApiResponse({ status: 400, description: 'Invalid/expired/used token or weak password' })
  async activate(@Body() dto: ActivateAccountDto, @Req() req: Request) {
    return this.authService.activateAccount(dto, extractRequestMeta(req));
  }
}
