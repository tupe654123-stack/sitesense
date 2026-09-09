import { PersonaId } from "./types";

export interface ProgressEvent {
  persona: PersonaId;
  personaLabel: string;
  message: string;
  timestamp: string;
}

const MAX_EVENTS = 200;
let events: ProgressEvent[] = [];

/**
 * מאפס את פיד ההתקדמות - נקרא בתחילת כל ריצה חדשה כדי שהלקוח לא יראה
 * שאריות מריצה קודמת. היומן גלובלי יחיד (לא מפוצל לפי run-id), בהתאם
 * להנחה שבכל רגע נתון רצה בדיקה אחת בלבד מול הממשק.
 */
export function resetProgress(): void {
  events = [];
}

export function pushProgress(event: Omit<ProgressEvent, "timestamp">): void {
  events.push({ ...event, timestamp: new Date().toISOString() });
  if (events.length > MAX_EVENTS) {
    events = events.slice(-MAX_EVENTS);
  }
}

export function getProgress(): ProgressEvent[] {
  return events;
}
