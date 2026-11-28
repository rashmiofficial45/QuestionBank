import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/modules/editorial-auth";
import { signOutEditor } from "../admin-login/actions";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const account = await requireAdmin();
  return <Shell admin owner={account.role === "owner"} accountControls={
    <form className="flex items-center gap-2" action={signOutEditor}>
      <span className="hidden text-sm text-muted-foreground sm:inline">{account.username} · {account.role === "owner" ? "Owner" : "Admin"}</span>
      <Button type="submit" size="sm" variant="outline">Sign out</Button>
    </form>
  }>{children}</Shell>;
}
