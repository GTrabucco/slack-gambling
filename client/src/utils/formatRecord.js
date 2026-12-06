// "W-L" or "W-L-P" (pushes only shown when non-zero).
export const formatRecord = (record) => {
  if (!record) return "";
  const { wins = 0, losses = 0, pushes = 0 } = record;
  return pushes ? `${wins}-${losses}-${pushes}` : `${wins}-${losses}`;
};
