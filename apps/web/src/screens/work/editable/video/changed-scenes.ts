import type { Video } from "@polen/shared";

export function changedScenes(previous: Video, next: Video): string[] {
  const before = new Map(previous.scenes.map((scene) => [scene.id, JSON.stringify(scene)]));
  return next.scenes.filter((scene) => before.get(scene.id) !== JSON.stringify(scene)).map((scene) => scene.id);
}
