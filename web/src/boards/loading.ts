export function skeletonShape(view: string): "cells" | "rows" | "chart" | "map" | "ribbon" | "log" {
  switch (view) {
    case "host": case "activity": case "attention": case "docker_disk": return "cells";
    case "charts": case "history": return "chart";
    case "memory": return "map";
    case "pulse": return "ribbon";
    case "logs": return "log";
    default: return "rows";
  }
}
