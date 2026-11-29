import { pageWindow } from "@/lib/study-controls";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem,
  PaginationLink, PaginationNext, PaginationPrevious,
} from "@/components/ui/pagination";

export function StudyPagination({ path, label, page, pageCount }: {
  path: string;
  label: string;
  page: number;
  pageCount: number;
}) {
  if (pageCount <= 1) return null;
  const href = (number: number) => `${path}?page=${number}`;
  return <Pagination aria-label={label} className="mt-5">
    <PaginationContent className="flex-wrap justify-center">
      {page > 1 && <PaginationItem><PaginationPrevious href={href(page - 1)} /></PaginationItem>}
      {pageWindow(page, pageCount).map((entry, index) => <PaginationItem key={entry === "gap" ? `gap-${index}` : entry}>
        {entry === "gap" ? <PaginationEllipsis /> : <PaginationLink href={href(entry)} isActive={entry === page} aria-label={`Page ${entry}`}>{entry}</PaginationLink>}
      </PaginationItem>)}
      {page < pageCount && <PaginationItem><PaginationNext href={href(page + 1)} /></PaginationItem>}
    </PaginationContent>
  </Pagination>;
}
