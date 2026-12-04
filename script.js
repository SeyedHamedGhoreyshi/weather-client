"use strict";

const CACHE_TTL = 30 * 60 * 1000;
const UNIT_KEY = "weather:unit";
const form = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const searchButton = document.getElementById("search-button");
const status = document.getElementById("status");
const resultsSection = document.getElementById("results-section");
const resultsList = document.getElementById("city-results");
const recentSection = document.getElementById("recent-section");
const recentList = document.getElementById("recent-cities");
const weatherSection = document.getElementById("weather-section");
const currentCard = document.getElementById("current-card");
const forecastGrid = document.getElementById("forecast");
const dataSource = document.getElementById("data-source");
const unitButton = document.getElementById("unit-button");
let busy = false;
let displayedWeather = null;
let unit = readStorage(UNIT_KEY) === "F" ? "F" : "C";
let recentCities = [];

// Match WMO codes once for both current and daily weather.
function getWeather(code) {
  switch (code) {
    case 0: return { description: "صاف", icon: "☀️" };
    case 1: case 2: return { description: "کمی ابری", icon: "🌤️" };
    case 3: return { description: "ابری", icon: "☁️" };
    case 45: case 48: return { description: "مه", icon: "🌫️" };
    case 51: case 53: case 55: case 56: case 57:
      return { description: "نم‌نم باران", icon: "🌦️" };
    case 61: case 63: case 65: case 66: case 67:
      return { description: "باران", icon: "🌧️" };
    case 71: case 73: case 75: case 77: return { description: "برف", icon: "❄️" };
    case 80: case 81: case 82: return { description: "رگبار باران", icon: "🌧️" };
    case 85: case 86: return { description: "رگبار برف", icon: "🌨️" };
    case 95: case 96: case 99: return { description: "رعد و برق", icon: "⛈️" };
    default: return { description: "نامشخص", icon: "❔" };
  }
}

// Read saved JSON without letting storage failures interrupt the page.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Save preferences and raw responses when storage is available.
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Weather remains usable when storage is blocked or full.
  }
}

// Identify a location independently of its translated name.
function cacheKey(city) {
  return `weather:${city.latitude}:${city.longitude}`;
}

// Move a successfully displayed city to the front of history.
function rememberCity(city) {
  const cities = [city];
  for (const previous of recentCities) {
    if (cacheKey(previous) !== cacheKey(city) && cities.length < 5) cities.push(previous);
  }
  recentCities = cities;
  renderRecentCities();
}

// Check the daily structure while allowing missing measurements.
function validForecast(data) {
  if (!data || !data.current || typeof data.current !== "object" ||
      Array.isArray(data.current) || !data.daily || !Array.isArray(data.daily.time) ||
      data.daily.time.length !== 7) return false;
  for (const date of data.daily.time) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) return false;
  }
  for (const field of ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"]) {
    const values = data.daily[field];
    if (values != null && (!Array.isArray(values) || values.length !== 7)) return false;
  }
  return true;
}

// Keep expired entries available for a failed refresh.
function readCache(city) {
  const cached = readStorage(cacheKey(city));
  if (!cached || !Number.isFinite(cached.timestamp) || cached.timestamp < 0 ||
      cached.timestamp > Date.now() || !validForecast(cached.data)) return null;
  return cached;
}

// Fetch JSON and reject HTTP and API-level failures.
async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("HTTP error");
  const data = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data) || data.error) {
    throw new Error("Invalid response");
  }
  return data;
}

// Search for up to five locations using the trimmed input.
async function searchCities(name) {
  const params = new URLSearchParams({ name, count: "5", language: "fa" });
  const data = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
  if (data.results === undefined) return [];
  if (!Array.isArray(data.results)) throw new Error("Invalid locations");
  const cities = data.results.slice(0, 5);
  for (const city of cities) {
    if (!city || typeof city.name !== "string" || !city.name.trim() ||
        !Number.isFinite(city.latitude) || !Number.isFinite(city.longitude)) {
      throw new Error("Invalid location");
    }
  }
  return cities;
}

// Request the assignment's current and seven-day forecast fields.
async function fetchForecast(city) {
  const params = new URLSearchParams({
    latitude: city.latitude,
    longitude: city.longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "7"
  });
  const data = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (!validForecast(data)) throw new Error("Invalid forecast");
  return data;
}

// Use fresh cache first, then live data, then matching stale data.
async function loadWeather(city) {
  const cached = readCache(city);
  let entry = cached;
  let source = "cache";
  if (!cached || Date.now() - cached.timestamp >= CACHE_TTL) {
    try {
      const data = await fetchForecast(city);
      entry = { data, timestamp: Date.now() };
      writeStorage(cacheKey(city), entry);
      source = "live";
    } catch {
      if (!cached) {
        setStatus("دریافت وضعیت هوا ناموفق بود. اتصال اینترنت را بررسی و دوباره تلاش کنید.", true);
        return;
      }
      source = "stale";
    }
  }
  displayedWeather = entry.data;
  renderWeather(city, entry, source);
  rememberCity(city);
  setStatus(source === "stale" ? "دریافت دادهٔ تازه ناموفق بود؛ داده‌ی قدیمی همین شهر نمایش داده می‌شود." : "", source === "stale");
}

// Format numbers without confusing zero with missing values.
function formatValue(value, suffix) {
  if (!Number.isFinite(value)) return "نامشخص";
  const number = String(value).replace(/\d/g, function persianDigit(digit) {
    // Use Persian digits without changing the number's precision.
    return "۰۱۲۳۴۵۶۷۸۹"[digit];
  }).replace(".", "٫");
  return `${number} ${suffix}`;
}

// Convert raw Celsius only when formatting a temperature.
function formatTemperature(celsius) {
  if (!Number.isFinite(celsius)) return "نامشخص";
  let value = celsius;
  if (unit === "F") {
    const [digits, exponent = "0"] = String(celsius).split("e");
    const decimals = (digits.split(".")[1] || "").length - Number(exponent);
    // Multiplication by 1.8 needs at most one extra decimal place.
    value = Number((celsius * 9 / 5 + 32).toFixed(Math.min(100, Math.max(0, decimals + 1))));
  }
  return formatValue(value, `°${unit}`);
}

// Build a safe, descriptive location label with optional fields.
function cityLabel(city) {
  const parts = [city.name];
  if (city.admin1) parts.push(city.admin1);
  if (city.country) parts.push(city.country);
  return parts.join("، ");
}

// Build keyboard-operable location buttons for both city lists.
function createCityButton(city) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = cityLabel(city);
  button.disabled = busy;
  button.addEventListener("click", handleCityClick);
  // Load this button's known coordinates without geocoding.
  function handleCityClick() {
    selectCity(city);
  }
  return button;
}

// Render search matches without automatically selecting one.
function renderResults(cities) {
  resultsList.replaceChildren();
  for (const city of cities) {
    const item = document.createElement("li");
    item.append(createCityButton(city));
    resultsList.append(item);
  }
  resultsSection.hidden = false;
}

// Show this session's recent cities below the search form.
function renderRecentCities() {
  recentList.replaceChildren();
  for (const city of recentCities) recentList.append(createCityButton(city));
  recentSection.hidden = recentCities.length === 0;
}

// Render seven parallel daily entries with timezone-safe weekdays.
function renderForecast(data) {
  forecastGrid.replaceChildren();
  for (let i = 0; i < 7; i++) {
    const weather = getWeather(data.weather_code?.[i]);
    const card = document.createElement("article");
    card.className = "forecast-card";
    const heading = document.createElement("h3");
    heading.textContent = i === 0 ? "امروز" : new Date(`${data.time[i]}T00:00:00Z`).toLocaleDateString("fa-IR", { weekday: "long", timeZone: "UTC" });
    const icon = document.createElement("span");
    icon.className = "forecast-icon";
    icon.textContent = weather.icon;
    icon.setAttribute("role", "img");
    icon.setAttribute("aria-label", weather.description);
    card.append(heading, icon);
    for (const [label, value] of [["بیشینه", data.temperature_2m_max?.[i]], ["کمینه", data.temperature_2m_min?.[i]]]) {
      const line = document.createElement("p");
      line.textContent = label;
      const temperature = document.createElement("span");
      temperature.className = "temperature";
      temperature.dir = "ltr";
      temperature.textContent = formatTemperature(value);
      line.append(temperature);
      card.append(line);
    }
    const rain = document.createElement("p");
    rain.className = "rain";
    rain.append("احتمال بارش ");
    const probability = document.createElement("bdi");
    probability.dir = "ltr";
    probability.textContent = formatValue(data.precipitation_probability_max?.[i], "%");
    rain.append(probability);
    card.append(rain);
    forecastGrid.append(card);
  }
}

// Update all temperature fields without modifying the raw response.
function renderTemperatures() {
  unitButton.textContent = unit === "C" ? "نمایش به فارنهایت" : "نمایش به سلسیوس";
  if (!displayedWeather) return;
  document.getElementById("current-temperature").textContent = formatTemperature(displayedWeather.current.temperature_2m);
  document.getElementById("apparent-temperature").textContent = formatTemperature(displayedWeather.current.apparent_temperature);
  renderForecast(displayedWeather.daily);
}

// Show the selected city's weather and its actual data source.
function renderWeather(city, entry, source) {
  const current = entry.data.current;
  const weather = getWeather(current.weather_code);
  document.getElementById("city-name").textContent = city.name;
  document.getElementById("city-region").textContent = [city.admin1, city.country].filter(Boolean).join("، ");
  document.getElementById("current-description").textContent = weather.description;
  document.getElementById("current-icon").textContent = weather.icon;
  document.getElementById("humidity").textContent = formatValue(current.relative_humidity_2m, "%");
  document.getElementById("wind").textContent = formatValue(current.wind_speed_10m, "km/h");
  currentCard.classList.toggle("is-night", current.is_day === 0);
  const age = Math.floor((Date.now() - entry.timestamp) / 60000).toLocaleString("fa-IR");
  dataSource.textContent = source === "live" ? "" :
    `${source === "stale" ? "داده‌ی قدیمی" : "داده از حافظه موقت"} — دریافت شده ${age} دقیقه پیش`;
  dataSource.classList.toggle("is-stale", source === "stale");
  renderTemperatures();
  weatherSection.hidden = false;
}

// Replace outdated feedback with a single inline message.
function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

// Lock request controls to prevent overlapping city requests.
function setBusy(value) {
  busy = value;
  searchButton.disabled = value;
  form.setAttribute("aria-busy", String(value));
  for (const button of document.querySelectorAll("#city-results button, #recent-cities button")) button.disabled = value;
}

// Clear old results and weather before starting a new lookup.
function clearDisplay() {
  resultsSection.hidden = true;
  resultsList.replaceChildren();
  weatherSection.hidden = true;
  displayedWeather = null;
  setStatus("");
}

// Search by click or Enter without navigating away from the page.
async function handleSubmit(event) {
  event.preventDefault();
  if (busy) return;
  clearDisplay();
  const name = cityInput.value.trim();
  if (!name) {
    setStatus("لطفاً نام شهر را وارد کنید.", true);
    cityInput.focus();
    return;
  }
  setBusy(true);
  try {
    const cities = await searchCities(name);
    if (cities.length === 0) setStatus("شهری با این نام پیدا نشد");
    else if (cities.length === 1) await loadWeather(cities[0]);
    else {
      renderResults(cities);
    }
  } catch {
    setStatus("سرویس جستجوی شهر در دسترس نیست. اتصال اینترنت را بررسی و دوباره تلاش کنید.", true);
  } finally {
    setBusy(false);
  }
}

// Load a search match or recent city through the same cache flow.
async function selectCity(city) {
  if (busy) return;
  clearDisplay();
  setBusy(true);
  cityInput.value = city.name;
  try {
    await loadWeather(city);
  } finally {
    setBusy(false);
  }
}

// Persist the unit preference and redraw temperatures locally.
function handleUnitClick() {
  unit = unit === "C" ? "F" : "C";
  writeStorage(UNIT_KEY, unit);
  renderTemperatures();
}

form.addEventListener("submit", handleSubmit);
unitButton.addEventListener("click", handleUnitClick);
renderRecentCities();
renderTemperatures();
