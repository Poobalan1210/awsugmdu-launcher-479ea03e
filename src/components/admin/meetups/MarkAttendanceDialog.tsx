import { useAuth } from '@/contexts/AuthContext';
import { getAccess } from '@/lib/access';
import * as React from 'react';
import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { CheckCircle, XCircle, Clock, User, Upload, ClipboardCheck, Shield } from 'lucide-react';
import { Meetup } from '@/lib/types';
import { toast } from 'sonner';
import { parseCsv } from '@/lib/csv';

// Mark Attendance Dialog
export function MarkAttendanceDialog({
  meetup,
  onSuccess,
  open: externalOpen,
  onOpenChange: externalOnOpenChange,
  hideTrigger = false,
}: {
  meetup: Meetup;
  onSuccess?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const canSetPoints = getAccess(useAuth().user).isAdmin;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = externalOnOpenChange ?? setInternalOpen;
  const [loading, setLoading] = useState(false);
  const [memberIdsText, setMemberIdsText] = useState('');
  const [pointsPerAttendee, setPointsPerAttendee] = useState(meetup.attendeePoints ?? 50);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<any>(null);

  // Parse a Meetup attendees CSV and extract the "Member ID" column.
  // Handles quoted fields (values may contain commas) and a header row.
  const parseMemberIdsFromCsv = (text: string): string[] => {
    const rows = parseCsv(text);
    if (rows.length === 0) return [];

    // Locate the "Member ID" column from the header row
    const header = rows[0].map(h => h.trim().toLowerCase());
    let memberIdCol = header.findIndex(h => h === 'member id' || h === 'memberid');
    if (memberIdCol === -1) {
      // Fallback: the 3rd column in Meetup's export is the Member ID
      memberIdCol = 2;
    }

    const ids: string[] = [];
    for (let i = 1; i < rows.length; i++) {
      const value = (rows[i][memberIdCol] || '').trim();
      // Keep only numeric member IDs (Meetup profile IDs). Non-numeric
      // "URL name" values can't be matched against stored membership URLs.
      if (/^\d+$/.test(value)) {
        ids.push(value);
      }
    }
    return [...new Set(ids)];
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      const ids = parseMemberIdsFromCsv(text);

      if (ids.length === 0) {
        toast.error('No numeric Member IDs found. Make sure this is the Meetup attendees CSV.');
        return;
      }

      setMemberIdsText(ids.join('\n'));
      toast.success(`Loaded ${ids.length} Meetup member IDs from CSV`);
    };
    reader.readAsText(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setResults(null);

    try {
      // Parse member IDs from textarea (one per line or comma-separated)
      const memberIds = memberIdsText
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(s => /^\d+$/.test(s));

      if (memberIds.length === 0) {
        toast.error('Please provide at least one numeric Meetup member ID');
        setLoading(false);
        return;
      }

      const { markMeetupAttendance } = await import('@/lib/meetups');
      const response = await markMeetupAttendance(meetup.id, {
        memberIds,
        pointsPerAttendee
      });

      setResults(response);

      if (response.summary.successful > 0) {
        toast.success(`Attendance marked for ${response.summary.successful} attendees!`);
        onSuccess?.();
      } else {
        toast.warning('No attendance was marked. Check the results below.');
      }
    } catch (error) {
      console.error('Error marking attendance:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to mark attendance');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setOpen(false);
    setMemberIdsText('');
    setPointsPerAttendee(meetup.attendeePoints ?? 50);
    setResults(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1">
            <ClipboardCheck className="h-4 w-4" />
            Mark Attendance
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mark Attendance - {meetup.title}</DialogTitle>
          <DialogDescription>
            Upload the Meetup event attendees CSV (or paste Member IDs). Points are
            awarded to Meetup-verified members and they're added as participants.
          </DialogDescription>
        </DialogHeader>

        {!results ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label>Upload Meetup Attendees CSV</Label>
              <div className="flex gap-2">
                <Input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleFileUpload}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4 mr-2" />
                  Browse
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                The exported Meetup CSV with the "Member ID" column. Only numeric
                Member IDs are matched.
              </p>
            </div>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground">Or enter manually</span>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Meetup Member IDs *</Label>
              <Textarea
                placeholder="456181201&#10;481383694&#10;479139978"
                value={memberIdsText}
                onChange={(e) => setMemberIdsText(e.target.value)}
                rows={10}
                required
                className="font-mono text-sm"
              />
              <p className="text-xs text-muted-foreground">
                Enter one numeric Member ID per line or separate with commas
              </p>
            </div>

            <div className="space-y-2">
              <Label>Points per Attendee</Label>
              <Input
                type="number"
                value={pointsPerAttendee}
                disabled={!canSetPoints}
                onChange={(e) => setPointsPerAttendee(Number(e.target.value))}
                min={1}
                max={500}
                required
              />
              <p className="text-xs text-muted-foreground">
                Each attendee will receive this many points
              </p>
            </div>



            <div className="flex gap-2 pt-4 border-t">
              <Button type="submit" className="flex-1" disabled={loading}>
                {loading ? (
                  <>
                    <Clock className="h-4 w-4 mr-2 animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <CheckCircle className="h-4 w-4 mr-2" />
                    Mark Attendance
                  </>
                )}
              </Button>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            {/* Summary */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <Card className="border-green-500/20 bg-green-500/5">
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-green-600">{results.summary.successful}</div>
                  <p className="text-xs text-muted-foreground">Success</p>
                </CardContent>
              </Card>
              <Card className="border-amber-500/20 bg-amber-500/5">
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-amber-600">{results.summary.alreadyMarked}</div>
                  <p className="text-xs text-muted-foreground">Already Marked</p>
                </CardContent>
              </Card>
              <Card className="border-purple-500/20 bg-purple-500/5">
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-purple-600">{results.summary.notVerified}</div>
                  <p className="text-xs text-muted-foreground">Not Verified</p>
                </CardContent>
              </Card>
              <Card className="border-blue-500/20 bg-blue-500/5">
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-blue-600">{results.summary.notFound}</div>
                  <p className="text-xs text-muted-foreground">Not Found</p>
                </CardContent>
              </Card>
              <Card className="border-red-500/20 bg-red-500/5">
                <CardContent className="p-3 text-center">
                  <div className="text-2xl font-bold text-red-600">{results.summary.errors}</div>
                  <p className="text-xs text-muted-foreground">Errors</p>
                </CardContent>
              </Card>
            </div>

            {/* Successful */}
            {results.results.success.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm text-green-600 flex items-center gap-2">
                  <CheckCircle className="h-4 w-4" />
                  Successfully Marked ({results.results.success.length})
                </h4>
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {results.results.success.map((item: any, index: number) => (
                    <div key={index} className="text-sm p-2 rounded bg-green-500/5 border border-green-500/20">
                      <div className="flex justify-between items-center">
                        <span className="font-medium">{item.name}</span>
                        <Badge variant="outline" className="text-green-600">
                          +{item.pointsAwarded} pts
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground">Member ID: {item.memberId}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Not Verified */}
            {results.results.notVerified?.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm text-purple-600 flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  Not Meetup-Verified ({results.results.notVerified.length})
                </h4>
                <p className="text-xs text-muted-foreground">
                  Recorded as attended and added as participants, but no points awarded
                  until they complete Meetup verification. Re-run this import after they
                  verify to award the points.
                </p>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {results.results.notVerified.map((item: any, index: number) => (
                    <div key={index} className="text-xs p-2 rounded bg-purple-500/5 border border-purple-500/20">
                      <span className="font-medium">{item.name || 'Unknown'}</span>
                      <span className="text-muted-foreground"> — Member ID: {item.memberId}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Already Marked */}
            {results.results.alreadyMarked.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm text-amber-600 flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  Already Marked ({results.results.alreadyMarked.length})
                </h4>
                <div className="text-xs text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                  {results.results.alreadyMarked.map((item: any, index: number) => (
                    <div key={index} className="p-2 rounded bg-amber-500/5 border border-amber-500/20">
                      {item.name ? `${item.name} — Member ID: ${item.memberId}` : `Member ID: ${item.memberId}`}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Not Found */}
            {results.results.notFound.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm text-blue-600 flex items-center gap-2">
                  <User className="h-4 w-4" />
                  Members Not Found ({results.results.notFound.length})
                </h4>
                <p className="text-xs text-muted-foreground">
                  No member in our system matches these Meetup Member IDs (they may not have signed up or completed verification).
                </p>
                <div className="text-xs text-muted-foreground space-y-1 max-h-32 overflow-y-auto">
                  {results.results.notFound.map((memberId: string, index: number) => (
                    <div key={index} className="p-2 rounded bg-blue-500/5 border border-blue-500/20">
                      Member ID: {memberId}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Errors */}
            {results.results.errors.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-semibold text-sm text-red-600 flex items-center gap-2">
                  <XCircle className="h-4 w-4" />
                  Errors ({results.results.errors.length})
                </h4>
                <div className="text-xs space-y-1 max-h-32 overflow-y-auto">
                  {results.results.errors.map((item: any, index: number) => (
                    <div key={index} className="p-2 rounded bg-red-500/5 border border-red-500/20">
                      <div className="font-medium">Member ID: {item.memberId}</div>
                      <div className="text-red-600">{item.error}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-4 border-t">
              <Button onClick={() => { handleClose(); setOpen(false); }} className="flex-1">
                Close
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
