import {
  Activity, Building2, ClipboardCheck, CreditCard, LayoutDashboard,
  IdCard, MessageCircle, UserRound, UsersRound, WalletCards,
} from 'lucide-react'

export const pages = [
  { path: '/dashboard', title: 'Dashboard', icon: LayoutDashboard, group: 'Workspace' },
  { path: '/business-approvals', title: 'Business Approvals', icon: ClipboardCheck, group: 'Workspace' },
  { path: '/businesses', title: 'Businesses', icon: Building2, group: 'Workspace' },
  { path: '/customers', title: 'Customers', icon: UsersRound, group: 'Workspace' },
  { path: '/membership-plans', title: 'Membership monitoring', icon: WalletCards, group: 'Commerce' },
  { path: '/customer-memberships', title: 'Customer memberships', icon: IdCard, group: 'Commerce' },
  { path: '/transactions', title: 'Transactions', icon: CreditCard, group: 'Commerce' },
  { path: '/customer-queries', title: 'Customer Queries', icon: MessageCircle, group: 'Support' },
  { path: '/business-queries', title: 'Business Queries', icon: MessageCircle, group: 'Support' },
  { path: '/activity-logs', title: 'Activity Logs', icon: Activity, group: 'Support' },
  { path: '/admin-profile', title: 'Admin Profile', icon: UserRound, group: null },
] as const

export type AdminPage = typeof pages[number]
