import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Transporter } from 'nodemailer';
import { AppConfig } from '../config/configuration';
import { maskUrlToken } from '../common/utils/crypto.util';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly fromAddress: string;
  private readonly nodeEnv: string;

  constructor(private readonly configService: ConfigService) {
    const smtp = this.configService.get<AppConfig['smtp']>('smtp');
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.fromAddress = smtp?.from ?? 'Real Estate ERP <no-reply@realestate-erp.local>';

    const auth = smtp?.user && smtp?.pass ? { user: smtp.user, pass: smtp.pass } : undefined;

    this.transporter = nodemailer.createTransport({
      host: smtp?.host ?? 'localhost',
      port: smtp?.port ?? 1025,
      secure: smtp?.secure ?? false,
      auth,
    });
  }

  async sendInvitationEmail(params: {
    to: string;
    name: string;
    activationUrl: string;
    expiresInHours: number;
  }): Promise<boolean> {
    const { to, name, activationUrl, expiresInHours } = params;
    const subject = 'Activate your Real Estate ERP account';
    const text = [
      `Hello ${name},`,
      '',
      'You have been invited to join the Real Estate Management ERP.',
      `Please activate your account using the link below (expires in ${expiresInHours} hours):`,
      '',
      activationUrl,
      '',
      'If you did not expect this invitation, you can safely ignore this email.',
    ].join('\n');

    return this.sendMail({
      to,
      subject,
      text,
      contextLabel: 'invitation',
      maskedUrl: maskUrlToken(activationUrl),
    });
  }

  async sendPasswordResetEmail(params: {
    to: string;
    resetUrl: string;
    expiresInMinutes: number;
  }): Promise<boolean> {
    const { to, resetUrl, expiresInMinutes } = params;
    const subject = 'Reset your Real Estate ERP password';
    const text = [
      'Hello,',
      '',
      'A password reset was requested for your account.',
      `Use the link below to set a new password (expires in ${expiresInMinutes} minutes):`,
      '',
      resetUrl,
      '',
      'If you did not request a password reset, you can safely ignore this email.',
    ].join('\n');

    return this.sendMail({
      to,
      subject,
      text,
      contextLabel: 'password-reset',
      maskedUrl: maskUrlToken(resetUrl),
    });
  }

  private async sendMail(params: {
    to: string;
    subject: string;
    text: string;
    contextLabel: string;
    maskedUrl: string;
  }): Promise<boolean> {
    if (this.nodeEnv === 'development') {
      // Never log raw tokens; view the full clickable link in MailHog UI.
      this.logger.log(
        `[DEV] Sending ${params.contextLabel} email to ${params.to} (link: ${params.maskedUrl})`,
      );
    }

    if (this.nodeEnv === 'test') {
      return true;
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown SMTP error';
      this.logger.error(`Failed to send ${params.contextLabel} email to ${params.to}: ${message}`);
      return false;
    }
  }
}
