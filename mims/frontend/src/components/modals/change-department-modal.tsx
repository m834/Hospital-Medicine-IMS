/**
 * Change Department Modal
 * Moves one user to another department (and optionally a sub-department) of
 * their hospital. Sends only departmentId / subDepartmentId — used by the
 * Registration Staff Manager, who may change nothing else about a user.
 */

'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import api, { getErrorMessage } from '@/lib/api';

interface Option {
  id: string;
  name: string;
  code: string;
  status: string;
}

export interface ChangeDepartmentUser {
  id: string;
  fullName: string;
  hospitalId: string;
  departmentId?: string | null;
  subDepartmentId?: string | null;
}

interface ChangeDepartmentModalProps {
  user: ChangeDepartmentUser | null;
  onClose: () => void;
  onUpdated: () => void;
}

// Radix Select cannot hold an empty value, so "no sub-department" is a sentinel.
const NO_SUB_DEPARTMENT = 'none';

export function ChangeDepartmentModal({ user, onClose, onUpdated }: ChangeDepartmentModalProps) {
  const [departments, setDepartments] = useState<Option[]>([]);
  const [subDepartments, setSubDepartments] = useState<Option[]>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [subDepartmentId, setSubDepartmentId] = useState(NO_SUB_DEPARTMENT);
  const [loadingDepartments, setLoadingDepartments] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load the hospital's departments and start from the user's current ones.
  useEffect(() => {
    if (!user) return;
    setError(null);
    setDepartmentId(user.departmentId || '');
    setSubDepartmentId(user.subDepartmentId || NO_SUB_DEPARTMENT);

    setLoadingDepartments(true);
    api
      .get(`/departments?hospitalId=${user.hospitalId}`)
      .then((res) => setDepartments((res.data || []).filter((d: Option) => d.status === 'ACTIVE')))
      .catch((err) => {
        setDepartments([]);
        setError(getErrorMessage(err));
      })
      .finally(() => setLoadingDepartments(false));
  }, [user]);

  // Sub-departments come from the chosen department only.
  useEffect(() => {
    if (!departmentId) {
      setSubDepartments([]);
      return;
    }
    api
      .get(`/sub-departments/department/${departmentId}`)
      .then((res) => setSubDepartments((res.data || []).filter((s: Option) => s.status === 'ACTIVE')))
      .catch(() => setSubDepartments([]));
  }, [departmentId]);

  const handleDepartmentChange = (value: string) => {
    setDepartmentId(value);
    setSubDepartmentId(NO_SUB_DEPARTMENT);
  };

  const handleSave = async () => {
    if (!user || !departmentId) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/users/${user.id}`, {
        departmentId,
        subDepartmentId: subDepartmentId === NO_SUB_DEPARTMENT ? null : subDepartmentId,
      });
      onUpdated();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const unchanged =
    departmentId === (user?.departmentId || '') &&
    subDepartmentId === (user?.subDepartmentId || NO_SUB_DEPARTMENT);

  return (
    <Dialog open={!!user} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change Department</DialogTitle>
          <DialogDescription>
            Move {user?.fullName} to another department. Nothing else about the user changes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Department</label>
            <Select value={departmentId} onValueChange={handleDepartmentChange} disabled={loadingDepartments || saving}>
              <SelectTrigger>
                <SelectValue placeholder={loadingDepartments ? 'Loading departments...' : 'Select a department'} />
              </SelectTrigger>
              <SelectContent>
                {departments.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {subDepartments.length > 0 && (
            <div className="space-y-2">
              <label className="text-sm font-medium">Sub-Department (optional)</label>
              <Select value={subDepartmentId} onValueChange={setSubDepartmentId} disabled={saving}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_SUB_DEPARTMENT}>None</SelectItem>
                  {subDepartments.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving || !departmentId || unchanged}>
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
