import SchoolDetailPage from "@/features/schools/SchoolDetailPage";

export default async function SchoolPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SchoolDetailPage key={id} id={id} />;
}
