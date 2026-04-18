"use client";

import { createContext, useContext } from "react";
import type { RepoItem } from "@/lib/repo-types";

type ReposContextValue = {
  repos: RepoItem[];
  isLoading: boolean;
  onSelectProject: (repoId: string) => void;
  onDeleteProject?: (repoId: string) => Promise<void>;
};

const ReposContext = createContext<ReposContextValue>({
  repos: [],
  isLoading: true,
  onSelectProject: () => {},
  onDeleteProject: async () => {},
});

export const ReposProvider = ReposContext.Provider;

export const useRepos = () => useContext(ReposContext);
