"use client";

import { useState, useEffect } from "react";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { CommentModeration } from "./CommentModeration";
import { RecentActivity } from "./RecentActivity";
import { ModActionsPanel } from "./ModActionsPanel";
import { ReportedComments } from "./ReportedComments";
import { ReportedPosts } from "./ReportedPosts";
import { LiveWall } from "./LiveWall";
import { QuickActions } from "./QuickActions";
import { ModerationStats } from "./ModerationStats";
import { UserModerationTab } from "./UserModerationTab";
import { BlogEditor } from "./BlogEditor";
import { AdSettingsPanel } from "./AdSettingsPanel";
import { MoneroPaymentsPanel } from "./MoneroPaymentsPanel";
import ContactTicketsPanel from "./ContactTicketsPanel";
import { ImageHashBlocklistPanel } from "./ImageHashBlocklistPanel";
import Link from "next/link";
import {
  FileText,
  BarChart3,
  AlertTriangle,
  MessageSquare,
  Clock,
  Shield,
  Ticket,
  Ban,
  Fingerprint,
} from "lucide-react";

type ModTab =
  | "overview"
  | "reports"
  | "posts"
  | "comments"
  | "activity"
  | "actions"
  | "hashes"
  | "banned"
  | "blog"
  | "ads"
  | "monero"
  | "contact";

/** Valid tabs for `?tab=` deep links (used by the contact staff mails). */
const MOD_TABS: ModTab[] = [
  "overview",
  "reports",
  "posts",
  "comments",
  "activity",
  "actions",
  "hashes",
  "banned",
  "blog",
  "ads",
  "monero",
  "contact",
];

/** `?tab=contact&ticket=<id>` — opens a single ticket, e.g. from a staff mail. */
function readDeepLink(): { tab: ModTab | null; ticket: string | null } {
  if (typeof window === "undefined") return { tab: null, ticket: null };
  const params = new URLSearchParams(window.location.search);
  const tab = params.get("tab");
  const ticket = params.get("ticket");
  return {
    tab: tab && (MOD_TABS as string[]).includes(tab) ? (tab as ModTab) : null,
    ticket: ticket && /^[a-f0-9]{24}$/i.test(ticket) ? ticket : null,
  };
}

export default function ModerationDashboard() {
  const [activeTab, setActiveTab] = useState<ModTab>("overview");
  const [deepLinkTicket, setDeepLinkTicket] = useState<string | null>(null);
  const [reportStats, setReportStats] = useState({ comments: 0, posts: 0 });
  const [contactOpen, setContactOpen] = useState(0);

  // Deep link from a contact mail: /moderation?tab=contact&ticket=<id>
  useEffect(() => {
    const deep = readDeepLink();
    if (!deep.tab) return;
    setActiveTab(deep.tab);
    setDeepLinkTicket(deep.ticket);
  }, []);

  useEffect(() => {
    const fetchReportCount = async () => {
      try {
        const response = await fetch(
          `/api/moderation/stats?_cache=${Date.now()}`,
        );
        if (response.ok) {
          const data = await response.json();
          setReportStats({
            comments: data.reportedComments || 0,
            posts: data.reportedPosts || 0,
          });
        }
      } catch {
        console.warn("Failed to fetch report count");
      }
    };

    fetchReportCount();
    const id = setInterval(fetchReportCount, 60000);
    return () => clearInterval(id);
  }, []);

  // Open contact tickets: badge on the tab + reason for the panel to poll.
  useEffect(() => {
    const fetchContactCount = async () => {
      try {
        const response = await fetch(
          `/api/moderation/contact-tickets?status=open&_cache=${Date.now()}`,
        );
        if (response.ok) {
          const data = await response.json();
          setContactOpen(data.counts?.open ?? 0);
        }
      } catch {
        console.warn("Failed to fetch contact ticket count");
      }
    };

    if (activeTab === "contact") return; // the panel polls while it is visible
    fetchContactCount();
    const id = setInterval(fetchContactCount, 60000);
    return () => clearInterval(id);
  }, [activeTab]);

  const tabs: { id: ModTab; label: string; icon: React.ReactNode; color: string; badge?: number }[] = [
    { id: "overview", label: "Overview", icon: <BarChart3 className="w-4 h-4" />, color: "bg-blue-600" },
    {
      id: "reports",
      label: "Reports",
      icon: <AlertTriangle className="w-4 h-4" />,
      color: "bg-red-600",
      badge: reportStats.comments + reportStats.posts || undefined,
    },
    { id: "comments", label: "Comments", icon: <MessageSquare className="w-4 h-4" />, color: "bg-green-600" },
    {
      id: "hashes",
      label: "Hash blocklist",
      icon: <Fingerprint className="w-4 h-4" />,
      color: "bg-purple-600",
    },
    { id: "activity", label: "Activity", icon: <Clock className="w-4 h-4" />, color: "bg-purple-600" },
    { id: "actions", label: "Mod Tools", icon: <Shield className="w-4 h-4" />, color: "bg-blue-600" },
    { id: "banned", label: "Banned users", icon: <Ban className="w-4 h-4" />, color: "bg-red-600" },
    {
      id: "contact",
      label: "Contact",
      icon: <Ticket className="w-4 h-4" />,
      color: "bg-orange-600",
      badge: contactOpen || undefined,
    },
    { id: "blog", label: "Blog", icon: <FileText className="w-4 h-4" />, color: "bg-orange-600" },
    { id: "ads", label: "Ad Banner", icon: <span className="text-sm">📢</span>, color: "bg-yellow-600" },
    { id: "monero", label: "Monero", icon: <span className="text-[10px] font-bold">XMR</span>, color: "bg-orange-600" },
  ];

  const renderTabContent = () => {
    switch (activeTab) {
      case "reports":
        return (
          <div className="space-y-6">
            <ReportedPosts />
            <ReportedComments />
          </div>
        );
      case "comments":
        return <CommentModeration />;
      case "hashes":
        return <ImageHashBlocklistPanel />;
      case "activity":
        return <RecentActivity />;
      case "actions":
        return <ModActionsPanel />;
      case "banned":
        return <UserModerationTab />;
      case "contact":
        return <ContactTicketsPanel initialTicketId={deepLinkTicket} />;
      case "blog":
        return <BlogEditor />;
      case "ads":
        return <AdSettingsPanel />;
      case "monero":
        return <MoneroPaymentsPanel />;
      default:
        return (
          <div className="space-y-6">
            <ModerationStats />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-4 flex items-center gap-2">
                    <Clock className="w-4 h-4" /> Recent Activity
                  </h2>
                  <RecentActivity />
                </div>

                <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-green-600 dark:text-green-400 mb-4 flex items-center gap-2">
                    <MessageSquare className="w-4 h-4" /> Latest Comments
                  </h2>
                  <CommentModeration />
                </div>
              </div>

              <div className="space-y-6">
                <QuickActions onTabChange={(tab) => setActiveTab(tab as ModTab)} />

                <button
                  onClick={() => setActiveTab("blog")}
                  className="flex items-center justify-center gap-2 w-full px-4 py-3 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-700 hover:to-blue-700 text-white font-bold transition-all shadow-lg shadow-purple-600/20"
                >
                  <FileText className="w-4 h-4" /> Create Blog Post
                </button>

                <LiveWall refreshInterval={15000} />
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-6">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-[96rem] flex-grow">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100">
            Moderation Dashboard
          </h1>
          <button
            onClick={() => setActiveTab("blog")}
            className="hidden md:flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium transition-colors"
          >
            <FileText className="w-4 h-4" /> New Post
          </button>
        </div>

        <div className="flex gap-1 mb-6 overflow-x-auto pb-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                activeTab === tab.id
                  ? `${tab.color} text-white shadow-lg`
                  : "bg-white/50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700/50"
              }`}
            >
              {tab.icon}
              {tab.label}
              {tab.badge && (
                <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-red-500 text-white min-w-[18px] text-center">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {renderTabContent()}
      </div>

      <Footer />
    </div>
  );
}
