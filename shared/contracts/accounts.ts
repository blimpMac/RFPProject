export type AccessLevel = 'staff' | 'approver';

export type StaffUser = {
  id: string;
  email: string;
  roles: string[];
  createdAt: string;
  lastSignInAt: string | null;
  protected: boolean;
  fullName: string | null;
  department: string | null;
  assignedDepartments: string[];
  logisticsPosition?: 1 | 2 | null;
  active: boolean;
  accessLevel: AccessLevel | null;
  /** null = Finance Manager has not configured this member; no request alerts are sent. */
  financeNotificationTypes: string[] | null;
};

export type SystemSetting = {
  key: string;
  value: Record<string, unknown>;
};

export type StaffUsersResponse = {
  ok: true;
  users: StaffUser[];
  canRemove: boolean;
};

export type SettingsResponse = {
  ok: true;
  settings: SystemSetting[];
};
