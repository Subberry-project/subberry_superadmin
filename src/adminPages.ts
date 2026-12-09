import {
  Activity, Building2, CircleAlert, ClipboardCheck, CreditCard, LayoutDashboard,
  MessageCircle, Tags, UserRound, UsersRound, WalletCards,
} from 'lucide-react'

export const pages = [
  { path: '/dashboard', title: 'Dashboard', icon: LayoutDashboard, group: 'Workspace' },
  { path: '/business-approvals', title: 'Business Approvals', icon: ClipboardCheck, group: 'Workspace' },
  { path: '/businesses', title: 'Businesses', icon: Building2, group: 'Workspace' },
  { path: '/customers', title: 'Customers', icon: UsersRound, group: 'Workspace' },
  { path: '/membership-plans', title: 'Membership Plans', icon: WalletCards, group: 'Commerce' },
  { path: '/loyalty-discounts', title: 'Loyalty & Discounts', icon: Tags, group: 'Commerce' },
  { path: '/transactions', title: 'Transactions', icon: CreditCard, group: 'Commerce' },
  { path: '/customer-queries', title: 'Customer Queries', icon: MessageCircle, group: 'Support' },
  { path: '/business-queries', title: 'Business Queries', icon: MessageCircle, group: 'Support' },
  { path: '/system-issues', title: 'System Issues', icon: CircleAlert, group: 'Support' },
  { path: '/activity-logs', title: 'Activity Logs', icon: Activity, group: 'Support' },
  { path: '/admin-profile', title: 'Admin Profile', icon: UserRound, group: 'Account' },
] as const

export type AdminPage = typeof pages[number]
