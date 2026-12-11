import * as React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Database,
  History,
  LayoutDashboard,
  Users,
} from 'lucide-react';
import type { EmployeeWithAttendance } from '@markme/shared';
import { useAttendanceData } from '@/hooks/use-attendance-data';
import { SPRING_SNAPPY, pageTransitionProps } from '@/lib/motion';
import { AppShell } from '@/components/AppShell';
import { AttendanceModal } from '@/components/AttendanceModal';
import {
  AttendanceWarningDialogs,
  useAttendanceSelection,
} from '@/components/AttendanceWarningDialogs';
import { WalkInModal } from '@/components/WalkInModal';
import { AuditLogTab } from '@/components/admin/AuditLogTab';
import { DataTab } from '@/components/admin/DataTab';
import { OverviewTab } from '@/components/admin/OverviewTab';
import { UsersRegionsTab } from '@/components/admin/UsersRegionsTab';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type AdminTab = 'overview' | 'data' | 'users' | 'audit';

const ADMIN_TABS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'data', label: 'Import & Export', icon: Database },
  { id: 'users', label: 'Users & Regions', icon: Users },
  { id: 'audit', label: 'Audit Log', icon: History },
];

export function AdminPage() {
  const [activeTab, setActiveTab] = React.useState<AdminTab>('overview');
  const [selectedEmployee, setSelectedEmployee] = React.useState<EmployeeWithAttendance | null>(
    null
  );
  const [isAttendanceOpen, setIsAttendanceOpen] = React.useState(false);
  const [isWalkInOpen, setIsWalkInOpen] = React.useState(false);

  const {
    employees,
    regions,
    isLoading,
    isSyncing,
    error,
    socketStatus,
    recentlyUpdatedIds,
    reloadAll,
    syncNow,
    upsertEmployeeLocally,
    removeEmployeeLocally,
  } = useAttendanceData();

  const openAttendanceFor = React.useCallback((emp: EmployeeWithAttendance) => {
    setSelectedEmployee(emp);
    setIsAttendanceOpen(true);
  }, []);

  const { handleSelectEmployee, warningDialogProps } = useAttendanceSelection(openAttendanceFor);

  const handleWalkInCreated = (newEmployee: EmployeeWithAttendance) => {
    upsertEmployeeLocally(newEmployee, true);
    openAttendanceFor(newEmployee);
  };

  const handleWalkInUseExisting = (existingEmployee: EmployeeWithAttendance) => {
    upsertEmployeeLocally(existingEmployee, false);
    handleSelectEmployee(existingEmployee);
  };

  return (
    <AppShell socketStatus={socketStatus}>
      <motion.div {...pageTransitionProps} className="flex flex-col gap-5">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as AdminTab)}>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <TabsList className="h-11 p-1">
              {ADMIN_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className="relative px-4 py-1.5 data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                  >
                    {isActive && (
                      <motion.span
                        layoutId="admin-tab-pill"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-md bg-card shadow-xs border border-border/60"
                      />
                    )}
                    <span className="relative z-10 inline-flex items-center gap-2">
                      <Icon className="size-4" />
                      <span>{tab.label}</span>
                    </span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>

          <TabsContent value="overview">
            <OverviewTab
              employees={employees}
              regions={regions}
              isLoading={isLoading}
              isSyncing={isSyncing}
              recentlyUpdatedIds={recentlyUpdatedIds}
              onSyncNow={() => void syncNow()}
              onSelectEmployee={handleSelectEmployee}
              onOpenWalkIn={() => setIsWalkInOpen(true)}
            />
          </TabsContent>

          <TabsContent value="data">
            <DataTab regions={regions} onDataReloaded={reloadAll} />
          </TabsContent>

          <TabsContent value="users">
            <UsersRegionsTab regions={regions} onRegionsChanged={reloadAll} />
          </TabsContent>

          <TabsContent value="audit">
            <AuditLogTab />
          </TabsContent>
        </Tabs>
      </motion.div>

      <AttendanceWarningDialogs {...warningDialogProps} />

      <AttendanceModal
        employee={selectedEmployee}
        open={isAttendanceOpen}
        onOpenChange={(nextOpen) => {
          setIsAttendanceOpen(nextOpen);
          if (!nextOpen) setSelectedEmployee(null);
        }}
        onSaved={(updated) => upsertEmployeeLocally(updated, true)}
        onDeleted={(empId) => removeEmployeeLocally(empId)}
      />

      <WalkInModal
        open={isWalkInOpen}
        onOpenChange={setIsWalkInOpen}
        regions={regions}
        employees={employees}
        onCreated={handleWalkInCreated}
        onUseExisting={handleWalkInUseExisting}
      />
    </AppShell>
  );
}
