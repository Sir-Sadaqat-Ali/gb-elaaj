"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { updateProfilePhotoAction } from "@/lib/actions/account";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { UploadField, type UploadResult } from "@/components/uploads/upload-field";

export function ProfilePhotoForm({ name, image }: { name: string; image?: string | null }) {
  const router = useRouter();
  const [upload, setUpload] = React.useState<UploadResult | null>(null);
  const [preview, setPreview] = React.useState<string | null | undefined>(image);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    setPreview(image);
  }, [image]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!upload?.fileKey) return;
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await updateProfilePhotoAction(formData);
      if (res.ok) {
        setPreview(res.image);
        setUpload(null);
        toast.success("Profile picture saved.");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <Avatar src={upload?.dataUrl ?? preview} name={name} size={72} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <input type="hidden" name="fileKey" value={upload?.fileKey ?? ""} />
        <input type="hidden" name="dataUrl" value={upload?.dataUrl ?? ""} />
        <UploadField
          category="profile-photo"
          value={upload}
          onUploaded={(res) => setUpload(res.fileKey ? res : null)}
          label="Profile picture"
          hint="PNG, JPG, or WebP. Large mobile photos are auto-resized."
        />
        <div className="mt-3 flex justify-end">
          <Button type="submit" size="sm" disabled={!upload?.fileKey || pending}>
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
            {pending ? "Saving…" : "Save picture"}
          </Button>
        </div>
      </div>
    </form>
  );
}
