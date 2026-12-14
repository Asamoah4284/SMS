import AdminOnly from '@/components/ui/AdminOnly';
import AdminsClientPage from './AdminsClientPage';

export const metadata = { title: 'Admins — DASE' };

export default function AdminsPage() {
  return (
    <AdminOnly>
      <AdminsClientPage />
    </AdminOnly>
  );
}
