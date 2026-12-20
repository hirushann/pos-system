'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ClipboardCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { startStockTake } from '@/src/actions/stocktake';

export function StartStockTakeButton() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await startStockTake(note.trim() || null);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    router.push(`/inventory/stock-take/${res.data!.id}`);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)} className="gap-1.5">
        <ClipboardCheck className="h-4 w-4" />
        Start stock-take
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Start a stock-take</DialogTitle>
            <DialogDescription>
              Your staff can then count parts shelf by shelf. Selling carries on as normal while you count.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={start} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="st-note">Name (optional)</Label>
              <Input id="st-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. December month end" />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy} className="gap-1.5">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Start counting
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
