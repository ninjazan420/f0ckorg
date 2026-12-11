"use client";

import Link from "next/link";
import {
  MessageSquare,
  AlertTriangle,
  Shield,
  FileText,
  Users,
} from "lucide-react";

interface QuickActionsProps {
  onTabChange?: (tab: string) => void;
}

export function QuickActions({ onTabChange }: QuickActionsProps) {
  const actions = [
    {
      label: "Review Reports",
      icon: <AlertTriangle className="w-4 h-4" />,
      color: "bg-red-500/20 hover:bg-red-500/30 text-red-700 dark:text-red-300 border-red-500/30",
      onClick: () => onTabChange?.("reports"),
    },
    {
      label: "Review Comments",
      icon: <MessageSquare className="w-4 h-4" />,
      color: "bg-green-500/20 hover:bg-green-500/30 text-green-700 dark:text-green-300 border-green-500/30",
      onClick: () => onTabChange?.("comments"),
    },
    {
      label: "Manage Users",
      icon: <Users className="w-4 h-4" />,
      color: "bg-purple-500/20 hover:bg-purple-500/30 text-purple-700 dark:text-purple-300 border-purple-500/30",
      onClick: () => onTabChange?.("actions"),
    },
  ];

  return (
    <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
      <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-2">
        <Shield className="w-4 h-4" /> Quick Actions
      </h2>
      <div className="space-y-2">
        {actions.map((action) => (
          <button
            key={action.label}
            onClick={action.onClick}
            className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium border transition-colors ${action.color}`}
          >
            {action.icon}
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}
