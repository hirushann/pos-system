import type { ReceiptData } from '@/src/lib/sales-ops';
import type { OfflineSale, OfflineSnapshot } from './types';

/** The bill to print for a sale made offline, from the till's own data. */
export function offlineReceiptData(sale: OfflineSale, shop: OfflineSnapshot['shop'] | null): ReceiptData {
  return {
    sale: {
      id: 0,
      receiptNumber: sale.receiptNumber,
      createdAt: new Date(sale.createdAt),
      status: 'completed',
      subtotal: sale.subtotal,
      discount: sale.discount,
      total: sale.total,
      amountTendered: sale.amountTendered,
      changeGiven: sale.changeGiven,
      paymentMethod: sale.paymentMethod,
      chequeNumber: sale.chequeNumber,
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      vehicleNo: sale.vehicleNo,
      priceLevel: sale.priceLevel,
      customerBalanceAfter: sale.customerBalanceAfter,
      dueDate: sale.paymentMethod === 'credit' ? sale.dueDate ?? null : null,
    },
    cashierName: sale.cashierName,
    items: sale.items.map((it, i) => ({
      id: i + 1,
      productName: it.productName,
      partNumber: it.partNumber,
      quantity: it.quantity,
      unit: it.unit,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
    })),
    shop: shop ?? { shopName: '', address: null, phone: null, receiptFooter: null },
  };
}
