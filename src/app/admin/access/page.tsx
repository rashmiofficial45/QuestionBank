import { asc } from "drizzle-orm";
import { UsersRound } from "lucide-react";
import { db } from "@/database";
import { editorialAccounts } from "@/database/schema";
import { AdminGrantForm, AdminRevokeForm } from "@/components/editorial-access-forms";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireOwner } from "@/modules/editorial-auth";

export const metadata = { title: "Manage access" };

export default async function ManageAccessPage() {
  await requireOwner();
  const accounts = await db.select({ id: editorialAccounts.id, username: editorialAccounts.username, role: editorialAccounts.role })
    .from(editorialAccounts).orderBy(asc(editorialAccounts.username));
  return <>
    <div className="page-heading">
      <span className="tile-icon"><UsersRound size={21} /></span>
      <h1>Manage access</h1>
      <p>Admins can upload, edit, publish, and delete papers. The owner manages accounts.</p>
    </div>
    <section className="panel bank-panel">
      <h2>Editorial accounts</h2>
      <Table aria-label="Editorial accounts">
        <TableHeader><TableRow><TableHead>Username</TableHead><TableHead>Role</TableHead><TableHead>Access</TableHead></TableRow></TableHeader>
        <TableBody>{accounts.map((account) => <TableRow key={account.id}>
          <TableCell>{account.username}</TableCell>
          <TableCell><Badge variant="secondary">{account.role === "owner" ? "Owner" : "Admin"}</Badge></TableCell>
          <TableCell>{account.role === "owner" ? "Permanent owner" : <AdminRevokeForm id={account.id} username={account.username} />}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </section>
    <section className="panel bank-panel admin-section">
      <h2>Grant admin access</h2>
      <AdminGrantForm />
    </section>
  </>;
}
