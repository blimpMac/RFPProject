export type AccessLevel = 'staff' | 'approver';

export type StaffUser = {
  id: string;
  email: string;
  roles: string[];
  createdAt: string;
  invitationPending?: boolean;
  lastSignInAt: string | null;
  protected: boolean;
  fullName: string | null;
  department: string | null;
  assignedDepartments: string[];
  logisticsPosition?: 1 | 2 | null;
  active: boolean;
  accessLevel: AccessLevel | null;
  /** null = No assignment, alerts or processing rights for this member. */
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
