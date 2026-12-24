import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PDFDocument from 'pdfkit';
import { formatDisplayDate, formatMoneyMinorUnits } from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { LeaseView } from './leases.select';
import {
  buildLeaseAgreementSections,
  LeaseAgreementTemplateData,
} from './templates/lease-agreement.template';

@Injectable()
export class LeasePdfService {
  private readonly companyName: string;
  private readonly locale: string;

  constructor(private readonly configService: ConfigService) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.companyName = app?.companyName ?? 'Real Estate Management ERP';
    this.locale = app?.locale ?? 'en-US';
  }

  async generate(lease: LeaseView, options?: { compress?: boolean }): Promise<Buffer> {
    const property = lease.unit.property;
    const propertyAddress = [property.addressLine, property.city, property.region, property.country]
      .filter(Boolean)
      .join(', ');

    const templateData: LeaseAgreementTemplateData = {
      companyName: this.companyName,
      leaseId: lease.id,
      status: lease.status,
      ownerName: property.owner.name,
      ownerEmail: property.owner.user.email,
      ownerPhone: property.owner.phone ?? '',
      tenantName: lease.tenant.name,
      tenantEmail: lease.tenant.user.email,
      tenantPhone: lease.tenant.phone ?? '',
      propertyName: property.name,
      propertyAddress,
      unitNumber: lease.unit.unitNumber,
      startDateFormatted: formatDisplayDate(lease.startDate, this.locale),
      endDateFormatted: formatDisplayDate(lease.endDate, this.locale),
      rentFormatted: formatMoneyMinorUnits(lease.rentAmount, lease.currency, this.locale),
      depositFormatted: formatMoneyMinorUnits(lease.depositAmount, lease.currency, this.locale),
      billingDay: lease.billingDay,
      currency: lease.currency,
      terms: lease.terms ?? '',
      generatedDateFormatted: formatDisplayDate(new Date(), this.locale),
    };

    const sections = buildLeaseAgreementSections(templateData);

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'LETTER',
        margin: 50,
        compress: options?.compress ?? true,
        info: {
          Title: `Lease Agreement - ${property.name} Unit ${lease.unit.unitNumber}`,
          Author: this.companyName,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (error: Error) => reject(error));

      doc.fontSize(20).font('Helvetica-Bold').text(this.companyName, { align: 'center' });
      doc.moveDown(0.25);
      doc.fontSize(14).font('Helvetica').text('LEASE AGREEMENT', { align: 'center' });
      doc.moveDown(1);

      for (const section of sections) {
        doc.fontSize(12).font('Helvetica-Bold').text(section.heading);
        doc.moveDown(0.3);
        doc.fontSize(10).font('Helvetica');
        for (const line of section.lines) {
          doc.text(line);
          doc.moveDown(0.2);
        }
        doc.moveDown(0.6);
      }

      // Signature blocks
      doc.moveDown(1.5);
      const startX = doc.x;
      const lineY = doc.y;
      doc
        .moveTo(startX, lineY)
        .lineTo(startX + 200, lineY)
        .stroke();
      doc
        .moveTo(startX + 280, lineY)
        .lineTo(startX + 480, lineY)
        .stroke();

      doc.fontSize(9).font('Helvetica');
      doc.text(`Landlord / Agent: ${property.owner.name}`, startX, lineY + 6, { width: 200 });
      doc.text(`Tenant: ${lease.tenant.name}`, startX + 280, lineY + 6, { width: 200 });
      doc.text('Date: ______________________', startX, lineY + 26, { width: 200 });
      doc.text('Date: ______________________', startX + 280, lineY + 26, { width: 200 });

      doc.end();
    });
  }
}
