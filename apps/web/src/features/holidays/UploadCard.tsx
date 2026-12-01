'use client';

import { useMutation } from '@tanstack/react-query';
import { AlertCircle, AlertTriangle, Download, FileUp, Loader2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Tag } from '@/components/status';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { fmtDay } from '@/lib/dates';
import type { ImportPreview, ImportPreviewRow, ImportResult } from '@/lib/types';
import { cn } from '@/lib/utils';

const STATUS_STYLE: Record<ImportPreviewRow['status'], { label: string; className: string }> = {
  new: { label: 'New', className: 'border-approved/40 bg-approved-tint text-approved-text' },
  update: { label: 'Rename', className: 'border-wfh/30 bg-wfh-tint text-wfh-text' },
  unchanged: { label: 'Unchanged', className: 'border-border bg-muted text-body' },
  error: { label: 'Error', className: 'border-primary/40 bg-secondary text-secondary-foreground' },
};

export function UploadCard({
  year,
  onImported,
}: {
  year: number;
  onImported: (r: ImportResult) => void;
}) {
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const resetAll = () => {
    setFile(null);
    setPreview(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const check = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Choose a file first');
      const form = new FormData();
      form.append('file', file);
      form.append('year', String(year));
      form.append('mode', mode);
      return (
        await api.post<ImportPreview>('/holidays/upload/preview', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      ).data;
    },
    onSuccess: setPreview,
    onError: (e) => {
      setPreview(null);
      toast.error(errorMessage(e));
    },
  });

  const confirm = useMutation({
    mutationFn: async (p: ImportPreview) => {
      const rows = p.rows
        .filter((r) => r.date)
        .map((r) => ({ date: r.date as string, name: r.name }));
      return (
        await api.post<ImportResult>('/holidays/upload/confirm', {
          year: p.year,
          mode: p.mode,
          rows,
        })
      ).data;
    },
    onSuccess: (res) => {
      toast.success(
        `Imported: ${res.created} added, ${res.updated} renamed, ${res.removed} removed, ${res.unchanged} unchanged`,
      );
      resetAll();
      onImported(res);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const hasErrors = (preview?.summary.errors ?? 0) > 0;
  const outdated = preview !== null && (preview.year !== year || preview.mode !== mode);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Upload full-year calendar</CardTitle>
        <CardDescription>CSV or Excel with columns: date, name (for {year})</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="h-11">
            <a href={`/api/holidays/template?format=csv&year=${year}`} download>
              <Download /> CSV template
            </a>
          </Button>
          <Button asChild variant="outline" className="h-11">
            <a href={`/api/holidays/template?format=xlsx&year=${year}`} download>
              <Download /> Excel template
            </a>
          </Button>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">When importing</legend>
          {(
            [
              {
                value: 'add',
                label: 'Add to existing',
                hint: 'Keeps current holidays; same dates are renamed.',
              },
              {
                value: 'replace',
                label: `Replace ${year} holidays`,
                hint: 'Deletes holidays not in the file.',
              },
            ] as const
          ).map((opt) => (
            <label
              key={opt.value}
              className={cn(
                'flex cursor-pointer gap-3 rounded-md border p-3',
                mode === opt.value ? 'border-primary bg-secondary' : '',
              )}
            >
              <input
                type="radio"
                name="import-mode"
                value={opt.value}
                checked={mode === opt.value}
                onChange={() => setMode(opt.value)}
                className="mt-1 accent-primary"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{opt.label}</span>
                <span className="text-xs text-muted-foreground">{opt.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="holiday-file">File</Label>
          <input
            ref={inputRef}
            id="holiday-file"
            type="file"
            accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
            }}
            className="block w-full text-sm text-body file:mr-3 file:h-11 file:rounded-md file:border file:border-border file:bg-white file:px-4 file:text-sm file:font-medium file:text-ink hover:file:bg-muted"
          />
        </div>

        <Button
          className="h-11 w-full"
          variant="outline"
          disabled={!file || check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? <Loader2 className="animate-spin" /> : <FileUp />} Check file
        </Button>

        {preview && (
          <div className="space-y-3">
            {outdated && (
              <Alert className="border-pending/50 bg-pending-tint text-pending-text">
                <AlertTriangle aria-hidden />
                <AlertDescription className="text-pending-text">
                  Year or mode changed since the check. Check the file again.
                </AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-1.5 text-xs">
              <Tag className="border-border bg-white text-ink">{preview.summary.total} rows</Tag>
              <Tag className={STATUS_STYLE.new.className}>{preview.summary.new} new</Tag>
              <Tag className={STATUS_STYLE.update.className}>{preview.summary.update} rename</Tag>
              <Tag className={STATUS_STYLE.unchanged.className}>
                {preview.summary.unchanged} unchanged
              </Tag>
              {preview.summary.errors > 0 && (
                <Tag icon={AlertTriangle} className={STATUS_STYLE.error.className}>
                  {preview.summary.errors} with errors
                </Tag>
              )}
            </div>

            <div className="max-h-80 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Row</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow
                      key={r.row}
                      className={r.status === 'error' ? 'bg-secondary/50' : undefined}
                    >
                      <TableCell className="text-muted-foreground tabular">{r.row}</TableCell>
                      <TableCell className="tabular">
                        {r.date ? fmtDay(r.date) : r.rawDate || '-'}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {r.name || '-'}
                        {r.existingName && r.status === 'update' && (
                          <span className="block text-xs text-muted-foreground">
                            was: {r.existingName}
                          </span>
                        )}
                        {[...r.errors, ...r.warnings].map((m) => (
                          <span
                            key={m}
                            className={cn(
                              'block text-xs',
                              r.errors.includes(m) ? 'text-primary' : 'text-pending-text',
                            )}
                          >
                            {m}
                          </span>
                        ))}
                      </TableCell>
                      <TableCell>
                        <Tag className={STATUS_STYLE[r.status].className}>
                          {STATUS_STYLE[r.status].label}
                        </Tag>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {preview.toRemove.length > 0 && (
              <Alert className="border-pending/50 bg-pending-tint text-pending-text">
                <AlertTriangle aria-hidden />
                <AlertTitle>
                  {preview.toRemove.length} existing holiday(s) will be removed
                </AlertTitle>
                <AlertDescription className="text-pending-text">
                  {preview.toRemove.map((h) => `${h.name} (${fmtDay(h.date)})`).join(', ')}
                </AlertDescription>
              </Alert>
            )}
            {hasErrors && (
              <Alert variant="destructive">
                <AlertCircle aria-hidden />
                <AlertDescription>
                  Fix the rows with errors in the file and check it again.
                </AlertDescription>
              </Alert>
            )}

            <div className="flex gap-2">
              <Button variant="outline" className="h-11 flex-1" onClick={resetAll}>
                Discard
              </Button>
              <Button
                className="h-11 flex-1"
                disabled={hasErrors || outdated || preview.summary.valid === 0 || confirm.isPending}
                onClick={() => confirm.mutate(preview)}
              >
                {confirm.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Confirm
                import
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
