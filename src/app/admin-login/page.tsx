import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { EditorLoginForm } from "@/components/editorial-access-forms";
import { adminHostEnabled, editorialAccount } from "@/modules/editorial-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Editorial sign in" };

export default async function AdminLoginPage() {
  if (!await adminHostEnabled()) notFound();
  if (await editorialAccount()) redirect("/admin");
  return <Shell>
    <div className="mx-auto grid max-w-lg gap-6">
      <div className="page-heading">
        <span className="tile-icon"><LockKeyhole size={20} /></span>
        <h1>Editorial sign in</h1>
        <p>Use your owner or admin account to open the editorial workspace.</p>
      </div>
      <section className="panel bank-panel"><EditorLoginForm /></section>
      <Link className="text-link" href="/">Back to the student workspace</Link>
    </div>
  </Shell>;
}
