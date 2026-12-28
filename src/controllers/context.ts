import { createContext, useContext } from "react";
import { type Workspace, type Page, type Draft } from "../models/types";
export type Edit = Draft & { id?: string };
export interface Ctx {
  w: Workspace;
  go: (p: Page) => void;
  compose: (d?: Edit) => void;
  notify: (s: string) => void;
  refresh: () => Promise<void>;
  run: (op: string, p?: Record<string, any>) => Promise<any>;
  busy: boolean;
}
export const Context = createContext<Ctx>(null!);
export const useWorkspace = () => useContext(Context);
