import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/modules/editorial-auth";
import { signOutEditor } from "../admin-login/actions";
import "./admin.css";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const account = await requireAdmin();
  return <Shell admin owner={account.role === "owner"} accountControls={
    <form className="admin-account" action={signOutEditor}>
      <span className="admin-account-name"><strong>{account.username}</strong><small>{account.role === "owner" ? "Owner" : "Admin"}</small></span>
      <Button type="submit" size="sm" variant="outline">Sign out</Button>
    </form>
  }>{children}</Shell>;
}
