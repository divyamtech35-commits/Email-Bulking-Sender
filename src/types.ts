export type Fields = Record<string, string>;
export interface Recipient {
  id: string;
  email: string;
  name: string;
  phone: string;
  fields: Fields;
}
export interface Attachment {
  id: string;
  name: string;
  size: number;
}
export interface Draft {
  name: string;
  subject: string;
  html: string;
  senderName: string;
  replyTo: string;
  attachments: Attachment[];
  recipientIds: string[];
}
export interface Campaign extends Draft {
  id: string;
  status: string;
  created: string;
  scheduled: string;
  archived?: boolean;
  historyTotals?: Partial<Record<"Sent" | "Failed" | "Skipped" | "Cancelled", number>>;
}
export interface Job {
  id: string;
  campaignId: string;
  email: string;
  status: string;
  scheduled: string;
  sent?: string;
  errorMessage?: string;
  attemptCount: number;
}
export interface Workspace {
  recipients: Recipient[];
  campaigns: Campaign[];
  templates: Campaign[];
  jobs: Job[];
  suppression: { id: string; email: string; reason: string }[];
  sender: string;
  limit: number;
  timezone: string;
  interval: number;
  used: number;
}
export const blankDraft: Draft = {
  name: "",
  subject: "",
  html: "",
  senderName: "",
  replyTo: "",
  attachments: [],
  recipientIds: [],
};
export const blank: Workspace = {
  recipients: [],
  campaigns: [],
  templates: [],
  jobs: [],
  suppression: [],
  sender: "",
  limit: 60,
  timezone: "Asia/Kolkata",
  interval: 60,
  used: 0,
};
export const pages = [
  "Dashboard",
  "Create Campaign",
  "All Campaigns",
  "Recipients",
  "Import Excel",
  "Email Templates",
  "Scheduled Emails",
  "Email History",
  "Reports and Analytics",
  "Suppression List",
  "Settings",
] as const;
export type Page = (typeof pages)[number];
