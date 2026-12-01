const DEFAULT_UNITS = {
  parameters: {
    temperature: { label: "Temperature", unit: "°C", decimals: 1 },
    speed_x: { label: "Speed X", unit: "m/s", decimals: 2 },
    speed_y: { label: "Speed Y", unit: "m/s", decimals: 2 },
    speed_z: { label: "Speed Z", unit: "m/s", decimals: 2 },
    displacement_x: { label: "Displacement X", unit: "m/s", decimals: 3 },
    displacement_z: { label: "Displacement Z", unit: "m/s", decimals: 3 },
    noise: { label: "Noise", unit: "m/s", decimals: 2 },
    voltage: { label: "Tegangan", unit: "V", decimals: 1 },
    current: { label: "Arus", unit: "A", decimals: 2 },
    frequency: { label: "Frekuensi", unit: "Hz", decimals: 2 },
  },
};

export async function loadUnitsConfig() {
  try {
    const res = await fetch("/config/units");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.parameters) {
      return data;
    }
  } catch (err) {
    console.warn("Falling back to default units config:", err.message);
  }
  return DEFAULT_UNITS;
}
