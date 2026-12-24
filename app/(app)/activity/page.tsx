import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSuperAdmin } from '@/src/lib/auth-guards';
import { ACTIVITY_AREAS, KEEP_DAYS, listActivity, listActivityUsers } from '@/src/lib/activity-log';
import { formatColomboDate, formatColomboTime } from '@/src/lib/dates';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Activity log' };
export const dynamic = 'force-dynamic';

type Search = { user?: string; area?: string; from?: string; to?: string; q?: string; page?: string };

const selectClass =
  'h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireSuperAdmin();
  const sp = await searchParams;
  const page = Math.max(Number.parseInt(sp.page ?? '1', 10) || 1, 1);
  const [{ rows, total, pageSize }, people] = await Promise.all([
    listActivity({ userId: sp.user, area: sp.area, from: sp.from, to: sp.to, q: sp.q, page }),
    listActivityUsers(),
  ]);
  const pages = Math.max(Math.ceil(total / pageSize), 1);
  const link = (p: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== 'page') params.set(k, v);
    if (p > 1) params.set('page', String(p));
    const qs = params.toString();
    return qs ? `/activity?${qs}` : '/activity';
  };
  const filtered = !!(sp.user || sp.area || sp.from || sp.to || sp.q);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Activity log</h1>
        <p className="text-sm text-muted-foreground">
          Who changed what, newest first: sales, voids, returns, prices, stock, customers, suppliers, settings, staff and
          sign-ins. Only you can see this page. Entries are kept for {KEEP_DAYS} days.
        </p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Person
          <select name="user" defaultValue={sp.user ?? ''} className={selectClass}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Area
          <select name="area" defaultValue={sp.area ?? ''} className={selectClass}>
            <option value="">All areas</option>
            {Object.entries(ACTIVITY_AREAS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          From
          <Input type="date" name="from" defaultValue={sp.from ?? ''} className="h-9 w-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          To
          <Input type="date" name="to" defaultValue={sp.to ?? ''} className="h-9 w-40" />
        </label>
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
          Search
          <Input name="q" defaultValue={sp.q ?? ''} placeholder="Bill number, part, customer, name..." className="h-9" />
        </label>
        <Button type="submit" size="sm" className="h-9">
          Show
        </Button>
        {filtered && (
          <Button asChild variant="ghost" size="sm" className="h-9">
            <Link href="/activity">Clear</Link>
          </Button>
        )}
      </form>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-36">When</TableHead>
              <TableHead className="w-48">Who</TableHead>
              <TableHead className="w-32">Area</TableHead>
              <TableHead>What happened</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                  {filtered ? 'Nothing matches these filters.' : 'Nothing has been recorded yet.'}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id} className="align-top">
                <TableCell className="whitespace-nowrap text-sm">
                  <div>{formatColomboDate(r.createdAt)}</div>
                  <div className="text-xs text-muted-foreground">{formatColomboTime(r.createdAt)}</div>
                </TableCell>
                <TableCell className="text-sm">
                  <div className="font-medium">{r.userName ?? 'Unknown'}</div>
                  <div className="text-xs text-muted-foreground">
                    {r.userRole ?? (r.userId ? '' : 'not signed in')}
                    {r.ip ? ` · ${r.ip}` : ''}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={r.action.endsWith('_failed') || /delete|void/.test(r.action) ? 'destructive' : 'secondary'}>
                    {ACTIVITY_AREAS[r.area as keyof typeof ACTIVITY_AREAS] ?? r.area}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-normal text-sm">
                  <div>{r.summary}</div>
                  {r.changes && r.changes.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {r.changes.map((c, i) => (
                        <li key={i}>
                          <span className="font-medium text-foreground">{c.field}:</span>{' '}
                          <span className="line-through decoration-muted-foreground/60">{c.from}</span> → {c.to}
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>
          {total === 0 ? 'No entries' : `Showing ${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total}`}
        </span>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm" aria-disabled={page <= 1} className={page <= 1 ? 'pointer-events-none opacity-50' : ''}>
            <Link href={link(page - 1)}>Previous</Link>
          </Button>
          <span className="self-center">
            Page {Math.min(page, pages)} of {pages}
          </span>
          <Button asChild variant="outline" size="sm" aria-disabled={page >= pages} className={page >= pages ? 'pointer-events-none opacity-50' : ''}>
            <Link href={link(page + 1)}>Next</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
