'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Hash, Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { saveNextBillNumber } from '@/src/actions/settings';

const PREFIX = 'INV-';

/** Owner: set the number the next bill gets, to carry on from the shop's old system. */
export function BillNumberCard({ lastNumber }: { lastNumber: number }) {
  const router = useRouter();
  const next = lastNumber + 1;
  const [value, setValue] = React.useState(String(next));
  const [saving, setSaving] = React.useState(false);

  const digits = value.trim();
  const valid = /^\d{1,8}$/.test(digits) && Number(digits) >= 1;
  const tooLow = valid && Number(digits) <= lastNumber;
  const unchanged = valid && Number(digits) === next;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || tooLow || unchanged) return;
    setSaving(true);
    try {
      const res = await saveNextBillNumber(Number(digits));
      if (!res.success) {
        toast.error(res.error || 'Could not save the bill number.');
        return;
      }
      toast.success(res.message);
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Hash className="h-5 w-5 text-primary" />
          Bill numbers
        </CardTitle>
        <CardDescription className="text-xs">
          Every bill gets the next number: {PREFIX}5028, {PREFIX}5029 and so on. To carry on from your old system, enter
          the number after its last bill. Bills made while offline keep their own till numbers (T1-000001).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-1.5 max-w-sm">
          <label htmlFor="nextBillNumber" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Next bill number
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-mono">{PREFIX}</span>
              <Input
                id="nextBillNumber"
                inputMode="numeric"
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ''))}
                className="h-10 pl-12 font-mono"
                disabled={saving}
              />
            </div>
            <Button type="submit" className="h-10 gap-1.5" disabled={saving || !valid || tooLow || unchanged}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </Button>
          </div>
          <p className={`text-[11px] ${tooLow ? 'text-destructive' : 'text-muted-foreground'}`}>
            {tooLow
              ? `${PREFIX}${lastNumber} has already been made, so the next bill must be ${PREFIX}${next} or higher.`
              : lastNumber > 0
                ? `Last bill: ${PREFIX}${lastNumber}. The number can only go up, never back.`
                : 'No bill has been made with these numbers yet. The number can only go up once bills are made.'}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
