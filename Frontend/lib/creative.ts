export type CreativeKind = "drawing" | "diagram" | "moodboard" | "storyboard"
export type Point = { x: number; y: number }
export type Shape = {
  id: string; type: "pen" | "rect" | "ellipse" | "line" | "text" | "image" | "panel"
  x: number; y: number; w?: number; h?: number; points?: Point[]; color?: string
  text?: string; asset?: string
}
export type CreativeDocument = { id: string; title: string; kind: CreativeKind; content: { xml: string; shapes: Shape[] } }
