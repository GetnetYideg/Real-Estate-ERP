export interface LeaseAgreementTemplateData {
  companyName: string;
  leaseId: string;
  status: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  tenantName: string;
  tenantEmail: string;
  tenantPhone: string;
  propertyName: string;
  propertyAddress: string;
  unitNumber: string;
  startDateFormatted: string;
  endDateFormatted: string;
  rentFormatted: string;
  depositFormatted: string;
  billingDay: number;
  currency: string;
  terms: string;
  generatedDateFormatted: string;
}

export interface LeaseAgreementSection {
  heading: string;
  lines: string[];
}

export function buildLeaseAgreementSections(
  data: LeaseAgreementTemplateData,
): LeaseAgreementSection[] {
  return [
    {
      heading: '1. Parties',
      lines: [
        `Property Management Company: ${data.companyName}`,
        `Landlord / Owner: ${data.ownerName}`,
        `Owner Contact: ${data.ownerEmail}${data.ownerPhone ? ` | ${data.ownerPhone}` : ''}`,
        `Tenant: ${data.tenantName}`,
        `Tenant Contact: ${data.tenantEmail}${data.tenantPhone ? ` | ${data.tenantPhone}` : ''}`,
      ],
    },
    {
      heading: '2. Premises',
      lines: [
        `Property: ${data.propertyName}`,
        `Address: ${data.propertyAddress}`,
        `Unit: ${data.unitNumber}`,
      ],
    },
    {
      heading: '3. Lease Term & Financial Terms',
      lines: [
        `Lease Reference: ${data.leaseId}`,
        `Lease Status: ${data.status}`,
        `Start Date: ${data.startDateFormatted}`,
        `End Date: ${data.endDateFormatted}`,
        `Monthly Rent: ${data.rentFormatted} (${data.currency})`,
        `Billing Day: Day ${data.billingDay} of each month`,
        `Security Deposit: ${data.depositFormatted} (${data.currency})`,
      ],
    },
    {
      heading: '4. Additional Terms & Conditions',
      lines: [
        data.terms ||
          'Standard residential/commercial lease terms apply in accordance with applicable local law. The Tenant agrees to pay rent on or before the billing day each month, maintain the premises in good condition, and provide written notice prior to vacating.',
      ],
    },
    {
      heading: '5. Signatures',
      lines: [
        `Generated on: ${data.generatedDateFormatted}`,
        'By signing below, both parties acknowledge and agree to the terms stated in this Residential/Commercial Lease Agreement.',
      ],
    },
  ];
}
