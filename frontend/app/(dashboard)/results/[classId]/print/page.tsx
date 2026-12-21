import PrintReportCards from './PrintReportCards';

interface Props {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ termId?: string; preview?: string }>;
}

export const metadata = { title: 'Report Cards — DASE' };

export default async function PrintPage({ params, searchParams }: Props) {
  const { classId } = await params;
  const { termId, preview } = await searchParams;
  return <PrintReportCards classId={classId} termId={termId ?? ''} preview={preview === '1'} />;
}
