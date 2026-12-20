export function scoreAnswer(correct, previousCombo, millisecondsRemaining) {
  if (!correct) return { points: 0, combo: 0 };
  const combo = Math.min(3, previousCombo + 1);
  const seconds = Math.max(0, Math.min(10, millisecondsRemaining / 1000));
  return { points: (100 + Math.floor(50 * seconds / 10)) * combo, combo };
}

export function baseReward(level, won) {
  const base = won === null ? 8 : won ? 10 : 6;
  const multiplier = level >= 7 ? 1.4 : level >= 4 ? 1.2 : 1;
  return Math.round(base * multiplier);
}

export function winner(users, scores) {
  if (scores[users[0]] === scores[users[1]]) return null;
  return scores[users[0]] > scores[users[1]] ? users[0] : users[1];
}
