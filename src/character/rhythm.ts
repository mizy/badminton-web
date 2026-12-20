/** 击球节奏判定。offsetMs 以挥拍相对最佳触球点的毫秒偏移表示，正数为偏晚。 */

export type RhythmGrade = 'perfect' | 'good' | 'early' | 'late' | 'miss'

export interface RhythmState {
  grade: RhythmGrade | 'ready'
  score: number
  streak: number
  offsetMs: number
}

export const RHYTHM_WINDOWS = {
  perfectMs: 34,
  goodMs: 82,
  // Leave a narrow late-save lane inside the 340ms physical contact window.
  // Beyond this point the player has missed the usable beat, even if the arm
  // is still in follow-through.
  playableMs: 260,
} as const

export function createRhythmState(): RhythmState {
  return { grade: 'ready', score: 0, streak: 0, offsetMs: 0 }
}

export function evaluateRhythm(offsetMs: number, previousStreak = 0): RhythmState {
  const safeOffset = Number.isFinite(offsetMs) ? offsetMs : RHYTHM_WINDOWS.playableMs
  const absolute = Math.abs(safeOffset)
  const grade: RhythmGrade = absolute <= RHYTHM_WINDOWS.perfectMs
    ? 'perfect'
    : absolute <= RHYTHM_WINDOWS.goodMs
      ? 'good'
      : absolute <= RHYTHM_WINDOWS.playableMs
        ? safeOffset < 0 ? 'early' : 'late'
        : 'miss'
  const score = grade === 'perfect' ? 1
    : grade === 'good' ? 0.84
      : grade === 'early' || grade === 'late' ? 0.4
        : 0.08
  const streak = grade === 'perfect' || grade === 'good' ? previousStreak + 1 : 0
  return { grade, score, streak, offsetMs: safeOffset }
}

export function rhythmMultiplier(rhythm: RhythmState): number {
  if (rhythm.grade === 'ready') return 1
  const streakBoost = Math.min(0.08, rhythm.streak * 0.015)
  return Math.min(1.08, 0.68 + rhythm.score * 0.32 + streakBoost)
}

export function rhythmLabel(grade: RhythmState['grade']): string {
  switch (grade) {
    case 'perfect': return '完美节奏'
    case 'good': return '节奏到点'
    case 'early': return '偏早'
    case 'late': return '偏晚'
    case 'miss': return '节奏失误'
    case 'ready': return '等待节拍'
  }
}
