import React, { useId } from 'react';
import { ChevronRight } from 'lucide-react';

export interface TableColumn<T> {
  key: string;
  label: string;
  isRowHeader?: boolean;
  render: (row: T) => React.ReactNode;
}

interface ResponsiveTableProps<T> {
  caption: string;
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  emptyText?: string;
  onRowClick?: (row: T) => void;
  rowActionLabel?: string;
}

/**
 * Semantic responsive data table following Modern Web Guidance (responsive-table & natural-interactions):
 * keyboard-scrollable region, sticky thead/row-headers, container-query stacked layout,
 * and clear hover/press/focus affordances for clickable rows.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  emptyText = '暂无数据',
  onRowClick,
  rowActionLabel = '查看详情',
}: ResponsiveTableProps<T>) {
  const captionId = useId();
  const totalCols = columns.length + (onRowClick ? 1 : 0);

  return (
    <div tabIndex={0} role="region" aria-labelledby={captionId} className="table-wrapper">
      <table className="responsive-table">
        <caption id={captionId}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} scope="col">
                {col.label}
              </th>
            ))}
            {onRowClick && (
              <th scope="col" className="row-chevron-col" aria-label={rowActionLabel}>
                <span className="visually-hidden">{rowActionLabel}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={totalCols} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '36px 24px' }}>
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                className={onRowClick ? 'clickable-row' : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
              >
                {columns.map((col, idx) =>
                  col.isRowHeader || idx === 0 ? (
                    <th key={col.key} scope="row">
                      {col.render(row)}
                    </th>
                  ) : (
                    <td key={col.key} data-label={col.label}>
                      {col.render(row)}
                    </td>
                  )
                )}
                {onRowClick && (
                  <td className="row-chevron-cell" aria-hidden="true">
                    <span className="row-enter-cue">
                      <span className="row-enter-text">{rowActionLabel}</span>
                      <ChevronRight size={16} className="row-chevron-icon" />
                    </span>
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
