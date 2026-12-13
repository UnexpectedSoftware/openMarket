import {expect} from 'chai';
import SqlInvoiceMapper from '../../../../openMarket/infrastructure/invoice/SqlInvoiceMapper';

function row(overrides = {}) {
  return {
    id: 'inv-1',
    series: '2026',
    number: 1,
    issued_at: '2026-10-15T22:41:07+02:00',
    issue_date: '2026-10-15',
    type: 'F2',
    issuer_json: null,
    corrects_invoice_id: null,
    corrects_invoice_number: null,
    corrects_issue_date: null,
    correction_reason: null,
    order_id: 'order-1',
    status: 'ISSUED',
    cancelled_at: null,
    total: 1.21,
    total_cents: 121,
    barcode: '1',
    name: 'Milk',
    price: 1.21,
    quantity: 1,
    amount: 1.21,
    price_cents: 121,
    quantity_milli: 1000,
    amount_cents: 121,
    vat_percent: 21,
    vat_kind: 'S1',
    vat_cause: null,
    kind: 'PRODUCT',
    weighted: 0,
    ...overrides
  };
}

describe('SqlInvoiceMapper', () => {
  const mapper = new SqlInvoiceMapper();

  it('maps a simplified invoice when no VAT rows were stored', () => {
    const invoice = mapper.toDomain({rows: [row()]});

    expect(invoice.type).to.equal('F2');
    expect(invoice.issuer).to.equal(null);
    expect(invoice.corrects).to.equal(null);
    expect(invoice.total.cents).to.equal(121);
    expect(invoice.lines[0].kind).to.equal('PRODUCT');
    expect(invoice.lines[0].weighted).to.equal(false);
    expect(invoice.breakdown[0].base.cents).to.equal(100);
    expect(invoice.breakdown[0].quota.cents).to.equal(21);
  });

  it('maps an R5 with negative cents, an issuer, and a weighed line', () => {
    const invoice = mapper.toDomain({
      rows: [row({
        type: 'R5',
        series: 'R2026',
        order_id: null,
        issuer_json: JSON.stringify({
          nif: 'B12345674',
          legalName: 'Shop',
          tradeName: null,
          address: {street: 'Mayor 1'}
        }),
        corrects_invoice_id: 'f2',
        corrects_invoice_number: '2026/000001',
        corrects_issue_date: '2026-10-15',
        correction_reason: 'Devolución',
        total_cents: -121,
        amount_cents: -121,
        kind: 'I',
        weighted: 1
      })],
      vatRows: [{
        kind: 'S1',
        percent: 21,
        cause: null,
        base_cents: -100,
        quota_cents: -21,
        gross_cents: -121
      }]
    });

    expect(invoice.type).to.equal('R5');
    expect(invoice.orderId).to.equal(null);
    expect(invoice.issuer.nif).to.equal('B12345674');
    expect(invoice.issuer.address.street).to.equal('Mayor 1');
    expect(invoice.reason).to.equal('Devolución');
    expect(invoice.corrects).to.deep.equal({
      invoiceId: 'f2',
      invoiceNumber: '2026/000001',
      issueDate: '2026-10-15'
    });
    expect(invoice.total.cents).to.equal(-121);
    expect(invoice.lines[0].kind).to.equal('I');
    expect(invoice.lines[0].amount.cents).to.equal(-121);
    expect(invoice.lines[0].weighted).to.equal(true);
    expect(invoice.breakdown[0].base.cents).to.equal(-100);
    expect(invoice.breakdown[0].quota.cents).to.equal(-21);
  });
});
