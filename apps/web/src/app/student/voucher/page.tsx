import { notFound } from 'next/navigation';
import Voucher from './Voucher';

export const metadata = { robots: { index: false, follow: false } };

export default function VoucherPage() {
  if (process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_BENEFIT_PREVIEW !== 'true') notFound();
  return <Voucher />;
}
