/**
 * Course physical and simulation constants for ECEG-3174.
 */

/** Speed of light used in course antenna and FSPL problems (matches A16, N2, N3). */
export const SPEED_OF_LIGHT_MPS = 3.0e8;

/** Exact SI speed of light for reference. */
export const SPEED_OF_LIGHT_EXACT_MPS = 299792458;

/** Boltzmann constant k in J/K (Chapter 4). */
export const BOLTZMANN_J_PER_K = 1.38e-23;

/** Standard reference noise temperature T0 in Kelvin (Chapter 1 & 4). */
export const T0_KELVIN = 290;

/** Thermal noise spectral density k*T0 in W/Hz (= 4.002e-21 W/Hz; course rounds to 4e-21). */
export const KT0_W_PER_HZ = BOLTZMANN_J_PER_K * T0_KELVIN;

/** Course thermal noise floor in dBm/Hz at T0 = 290 K (exact -173.977 dBm/Hz). */
export const KT0_DBM_PER_HZ = -174;

/** Course thermal noise floor in dBW/Hz at T0 = 290 K (exact -203.977 dBW/Hz). */
export const KT0_DBW_PER_HZ = -204;

/** Normalized load resistance R in ohms for power calculations. */
export const LOAD_RESISTANCE_OHM = 1;

/** Default Theory Check tolerances (percent). */
export const TOLERANCE_CLOSED_FORM_PCT = 1;
export const TOLERANCE_SIMULATION_PCT = 3;

/** Maximum allowed uploaded media duration (seconds). */
export const MAX_MEDIA_DURATION_SEC = 30;

/** Minimum dB floor for log-magnitude plots to avoid -Infinity. */
export const DB_FLOOR = -120;
