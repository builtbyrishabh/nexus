import { cn } from "~/lib/utils";
import { youTubeThumbnail } from "~/lib/youtube-url";

/** Load a YouTube poster eagerly for the hero and lazily elsewhere. */
export function VideoThumbnail({
  id,
  size,
  alt = "",
  fetchPriority,
  className,
}: {
  id: string;
  size: Parameters<typeof youTubeThumbnail>[1];
  alt?: string;
  fetchPriority?: "high";
  className?: string;
}) {
  const large = size === "maxresdefault";
  return (
    <img
      src={youTubeThumbnail(id, size)}
      alt={alt}
      width={large ? 1280 : 480}
      height={large ? 720 : 360}
      loading={fetchPriority ? "eager" : "lazy"}
      fetchPriority={fetchPriority}
      className={cn("aspect-video w-full rounded-lg bg-black object-cover", className)}
    />
  );
}
