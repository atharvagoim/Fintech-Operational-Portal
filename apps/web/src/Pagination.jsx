export default function Pagination({ currentPage, totalPages, totalRecords, onPageChange }) {
  if (!totalPages || totalPages <= 1) {
    return <div className="pagination-info">{totalRecords} record{totalRecords === 1 ? '' : 's'}</div>;
  }
  return (
    <div className="pagination">
      <span className="pagination-info">
        Page {currentPage} of {totalPages} · {totalRecords} record{totalRecords === 1 ? '' : 's'}
      </span>
      <div className="pagination-buttons">
        <button disabled={currentPage <= 1} onClick={() => onPageChange(currentPage - 1)}>Prev</button>
        <button disabled={currentPage >= totalPages} onClick={() => onPageChange(currentPage + 1)}>Next</button>
      </div>
    </div>
  );
}
