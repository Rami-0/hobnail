use super::*;
use widgets::{Forecast, ForecastDay, ForecastHour, StructuredBody};

const URL: &str = "https://api.open-meteo.com";
const URLS: &[&str] = &[URL, "https://api.open-meteo.com/"];
const LATITUDE: Field = Field {
    required: true,
    max_length: Some(24),
    max: Some(90),
    ..Field::new(
        "latitude",
        "Latitude",
        Kind::Decimal,
        "Decimal degrees from −90 to 90.",
    )
};
const LONGITUDE: Field = Field {
    required: true,
    max_length: Some(24),
    max: Some(180),
    ..Field::new(
        "longitude",
        "Longitude",
        Kind::Decimal,
        "Decimal degrees from −180 to 180.",
    )
};

const PLACE: Field = Field {
    max_length: Some(48),
    ..Field::new(
        "place",
        "Place name",
        Kind::Text,
        "Shown with the weather. Leave empty for the city of the place's time zone.",
    )
};

pub(super) const WEATHER: Provider = Provider {
    id: "weather",
    name: "Weather (Open-Meteo)",
    category: "Utilities",
    icon: "open-meteo",
    color: "#f59e0b",
    detect: None,
    description: "Show the weather now, the next 24 hours and the week ahead for coordinates you enter.",
    docs: "https://open-meteo.com/en/docs",
    public_internet: true,
    widget_only: true,
    contacts: "api.open-meteo.com receives your latitude and longitude. No key is needed for the free API.",
    // The location is each tile's own (widget options); the connection is
    // only the fixed public API.
    fields: &[
        Field { label: "API URL", default: Some(URL), choices: URLS, help: "Use the Open-Meteo forecast API.", ..SERVICE_URL },
        ENABLED,
    ],
    test,
    widgets: &[Widget {
        id: "forecast",
        name: "Weather forecast",
        description: "The temperature and conditions now, today's high and low, a curve of the next 24 hours and the week ahead, as the tile's size allows.",
        recommended: true,
        default_size: size(4, 3),
        min_size: size(2, 2),
        sample: r#"{"kind":"weather","place":"Lisbon","unit":"°C","wind_unit":"km/h","offset":0,"temp":19.4,"feels":18.6,"code":2,"day":true,"humidity":64,"wind":14,"hours":[{"time":1764075600,"temp":19.4,"rain":5,"code":2},{"time":1764082800,"temp":20.6,"rain":5,"code":1},{"time":1764090000,"temp":21.2,"rain":10,"code":2},{"time":1764097200,"temp":19.8,"rain":20,"code":3},{"time":1764104400,"temp":17.1,"rain":40,"code":61},{"time":1764111600,"temp":15.9,"rain":55,"code":61},{"time":1764118800,"temp":15.2,"rain":30,"code":3},{"time":1764126000,"temp":14.6,"rain":10,"code":2},{"time":1764133200,"temp":14.1,"rain":5,"code":1},{"time":1764140400,"temp":13.8,"rain":0,"code":0},{"time":1764147600,"temp":15.3,"rain":0,"code":0},{"time":1764154800,"temp":17.9,"rain":0,"code":1},{"time":1764162000,"temp":19.6,"rain":5,"code":2}],"days":[{"time":1764028800,"code":61,"high":21.2,"low":13.8,"rain":55},{"time":1764115200,"code":1,"high":20.4,"low":12.9,"rain":5},{"time":1764201600,"code":3,"high":18.1,"low":12.2,"rain":20},{"time":1764288000,"code":63,"high":16.5,"low":11.4,"rain":80},{"time":1764374400,"code":2,"high":17.8,"low":10.9,"rain":15}]}"#,
        fields: &[
            LATITUDE,
            LONGITUDE,
            Field { default: Some("°C"), choices: &["°C", "°F"], ..Field::new("units", "Temperature units", Kind::Select, "Fahrenheit also gives the wind in mph.") },
            Field { default: Some("true"), ..Field::new("outlook", "Week ahead", Kind::Bool, "Shown when the tile is tall enough.") },
            PLACE,
            Field { min: Some(900), default: Some("900"), ..PUBLIC_REFRESH },
        ],
        validate: no_widget_options,
        fetch,
    }],
};

/// Hours of the curve: now and the next 24.
const HOURS: usize = 25;
/// Days of the outlook, today first.
const DAYS: usize = 7;

#[derive(Deserialize)]
struct Response {
    #[serde(default)]
    timezone: String,
    #[serde(default)]
    utc_offset_seconds: i32,
    current: Current,
    hourly: Hourly,
    daily: Daily,
}

#[derive(Deserialize)]
struct Current {
    temperature_2m: Option<f32>,
    apparent_temperature: Option<f32>,
    relative_humidity_2m: Option<f32>,
    weather_code: Option<u16>,
    wind_speed_10m: Option<f32>,
    is_day: Option<u8>,
}

#[derive(Deserialize)]
struct Hourly {
    time: Vec<i64>,
    temperature_2m: Vec<Option<f32>>,
    precipitation_probability: Vec<Option<f32>>,
    weather_code: Vec<Option<u16>>,
}

#[derive(Deserialize)]
struct Daily {
    time: Vec<i64>,
    temperature_2m_max: Vec<Option<f32>>,
    temperature_2m_min: Vec<Option<f32>>,
    weather_code: Vec<Option<u16>>,
    precipitation_probability_max: Vec<Option<f32>>,
}

/// A coordinate from the tile's options. A connection saved before the
/// location moved onto the tile may still carry one.
fn coordinate<'a>(conn: &'a Conn<'_>, options: &'a Values, field: Field) -> Option<&'a str> {
    [options, conn.options()].into_iter().find_map(|values| {
        values
            .get(field.id)
            .filter(|value| field.accepts(value))
            .and_then(Value::as_str)
            .map(str::trim)
    })
}

/// A percentage from the API, kept in 0..=100.
fn percent(value: Option<f32>) -> Option<u8> {
    value
        .filter(|n| n.is_finite())
        .map(|n| n.round().clamp(0.0, 100.0) as u8)
}

/// "Europe/Lisbon" → "Lisbon"; an offset-only zone ("GMT") names no place.
fn zone_city(zone: &str) -> String {
    zone.rsplit_once('/')
        .map(|(_, city)| city.replace('_', " "))
        .unwrap_or_default()
}

async fn forecast(
    conn: &Conn<'_>,
    (latitude, longitude): (&str, &str),
    fahrenheit: bool,
    week: bool,
    place: &str,
) -> Result<StructuredBody, Fault> {
    let (units, wind_units, unit, wind_unit) = if fahrenheit {
        ("fahrenheit", "mph", "°F", "mph")
    } else {
        ("celsius", "kmh", "°C", "km/h")
    };
    let hours = HOURS.to_string();
    let days = DAYS.to_string();
    let response: Response = parse_json(
        conn.request(Step {
            query: &[
                ("latitude", Input::Text(latitude)),
                ("longitude", Input::Text(longitude)),
                (
                    "current",
                    Input::Text("temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day"),
                ),
                (
                    "hourly",
                    Input::Text("temperature_2m,precipitation_probability,weather_code"),
                ),
                (
                    "daily",
                    Input::Text("weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"),
                ),
                ("timezone", Input::Text("auto")),
                ("timeformat", Input::Text("unixtime")),
                ("temperature_unit", Input::Text(units)),
                ("wind_speed_unit", Input::Text(wind_units)),
                ("forecast_hours", Input::Text(&hours)),
                ("forecast_days", Input::Text(&days)),
            ],
            ..Step::get("v1/forecast")
        })
        .await?,
    )?;
    let (hourly, daily) = (response.hourly, response.daily);
    let hour_lengths = [
        hourly.temperature_2m.len(),
        hourly.precipitation_probability.len(),
        hourly.weather_code.len(),
    ];
    let day_lengths = [
        daily.temperature_2m_max.len(),
        daily.temperature_2m_min.len(),
        daily.weather_code.len(),
        daily.precipitation_probability_max.len(),
    ];
    if hourly.time.is_empty()
        || daily.time.is_empty()
        || hour_lengths.iter().any(|len| *len != hourly.time.len())
        || day_lengths.iter().any(|len| *len != daily.time.len())
    {
        return Err(Class::Protocol.into());
    }
    let current = response.current;
    let place = if place.is_empty() {
        zone_city(&response.timezone)
    } else {
        place.to_owned()
    };
    let mut body = StructuredBody::Weather(Box::new(Forecast {
        place: display_text(conn, place),
        unit: unit.into(),
        wind_unit: wind_unit.into(),
        offset: response.utc_offset_seconds,
        temp: current.temperature_2m,
        feels: current.apparent_temperature,
        code: current.weather_code,
        day: current.is_day != Some(0),
        humidity: percent(current.relative_humidity_2m),
        wind: current.wind_speed_10m,
        hours: (0..hourly.time.len().min(HOURS))
            .map(|i| ForecastHour {
                time: hourly.time[i],
                temp: hourly.temperature_2m[i],
                rain: percent(hourly.precipitation_probability[i]),
                code: hourly.weather_code[i],
            })
            .collect(),
        days: (0..daily.time.len().min(if week { DAYS } else { 1 }))
            .map(|i| ForecastDay {
                time: daily.time[i],
                code: daily.weather_code[i],
                high: daily.temperature_2m_max[i],
                low: daily.temperature_2m_min[i],
                rain: percent(daily.precipitation_probability_max[i]),
            })
            .collect(),
    }));
    body.limit();
    Ok(body)
}

fn fetch<'a>(conn: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let place = options
            .get(PLACE.id)
            .filter(|value| PLACE.accepts(value))
            .and_then(Value::as_str)
            .map_or("", str::trim);
        let (Some(latitude), Some(longitude)) = (
            coordinate(conn, options, LATITUDE),
            coordinate(conn, options, LONGITUDE),
        ) else {
            return Ok(StructuredBody::Unavailable {
                message: "Enter a latitude and longitude in this tile's Customize panel.".into(),
            });
        };
        if !conn.base_url_is_one_of(URLS) {
            return Err(Class::Blocked.into());
        }
        forecast(
            conn,
            (latitude, longitude),
            options.get("units").and_then(Value::as_str) == Some("°F"),
            options.get("outlook").and_then(Value::as_bool) != Some(false),
            place,
        )
        .await
    })
}

/// The API answers for any place; the test asks about 0°, 0°.
fn test<'a>(conn: &'a Conn<'_>) -> Job<'a, ()> {
    Box::pin(async move {
        if !conn.base_url_is_one_of(URLS) {
            return Err(Class::Blocked.into());
        }
        forecast(conn, ("0", "0"), false, false, "")
            .await
            .map(|_| ())
    })
}

#[cfg(test)]
mod tests {
    use super::super::batch_test::{exercise, Exchange};
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn fetches_now_the_next_hours_and_the_week_in_selected_units() {
        let options = Values::from_iter([
            ("latitude".into(), json!("52.52")),
            ("longitude".into(), json!("-13.41")),
        ]);
        let wire = "GET /prefix/v1/forecast?latitude=52.52&longitude=-13.41&current=temperature_2m%2Capparent_temperature%2Crelative_humidity_2m%2Cweather_code%2Cwind_speed_10m%2Cis_day&hourly=temperature_2m%2Cprecipitation_probability%2Cweather_code&daily=weather_code%2Ctemperature_2m_max%2Ctemperature_2m_min%2Cprecipitation_probability_max&timezone=auto&timeformat=unixtime&temperature_unit=fahrenheit&wind_speed_unit=mph&forecast_hours=25&forecast_days=7 HTTP/1.1";
        let response = r#"{"timezone":"America/New_York","utc_offset_seconds":-18000,"current":{"temperature_2m":62.4,"apparent_temperature":60.1,"relative_humidity_2m":71.6,"weather_code":2,"wind_speed_10m":8.2,"is_day":0},"hourly":{"time":[1764075600,1764079200],"temperature_2m":[62.4,61],"precipitation_probability":[5,140],"weather_code":[2,null]},"daily":{"time":[1764046800,1764133200],"temperature_2m_max":[63,64],"temperature_2m_min":[50,null],"weather_code":[2,95],"precipitation_probability_max":[20,null]}}"#;
        exercise(
            &WEATHER,
            &[],
            options,
            &[Exchange {
                request: wire,
                status: 200,
                body: response,
            }],
            |_, _| "",
            async |conn| {
                let body = forecast(conn, ("52.52", "-13.41"), true, true, "")
                    .await
                    .unwrap();
                let json = serde_json::to_value(body).unwrap();
                assert_eq!(json["kind"], "weather");
                assert_eq!(json["place"], "New York");
                assert_eq!(
                    (json["unit"].as_str(), json["wind_unit"].as_str()),
                    (Some("°F"), Some("mph"))
                );
                assert_eq!(json["offset"], -18000);
                assert_eq!(json["humidity"], 72);
                assert_eq!(json["day"], false);
                assert_eq!(json["hours"][1]["rain"], 100);
                assert_eq!(json["hours"][1]["code"], serde_json::Value::Null);
                assert_eq!(json["days"].as_array().unwrap().len(), 2);
                assert_eq!(json["days"][1]["code"], 95);
                assert_eq!(json["days"][1]["low"], serde_json::Value::Null);
            },
        )
        .await;
    }

    #[tokio::test]
    async fn a_tile_without_a_location_asks_for_one_and_contacts_nothing() {
        exercise(
            &WEATHER,
            &[],
            Values::new(),
            &[],
            |_, _| "",
            async |conn| {
                let body = fetch(conn, &Values::new()).await.unwrap();
                assert!(matches!(body, StructuredBody::Unavailable { .. }));
            },
        )
        .await;
    }

    #[test]
    fn a_place_comes_from_the_zone_when_none_is_given() {
        assert_eq!(zone_city("Europe/Lisbon"), "Lisbon");
        assert_eq!(zone_city("America/Argentina/Buenos_Aires"), "Buenos Aires");
        assert_eq!(zone_city("GMT"), "");
    }

    #[tokio::test]
    async fn malformed_forecasts_are_protocol_faults() {
        let options = Values::from_iter([
            ("latitude".into(), json!("52.52")),
            ("longitude".into(), json!("13.41")),
        ]);
        let bodies = [
            // A daily series shorter than its times.
            r#"{"current":{"temperature_2m":5,"weather_code":3},"hourly":{"time":[1],"temperature_2m":[5],"precipitation_probability":[0],"weather_code":[3]},"daily":{"time":[1],"temperature_2m_max":[],"temperature_2m_min":[1],"weather_code":[3],"precipitation_probability_max":[0]}}"#,
            r#"{"current":{"temperature_2m":"warm","weather_code":3},"hourly":{"time":[1],"temperature_2m":[5],"precipitation_probability":[0],"weather_code":[3]},"daily":{"time":[1],"temperature_2m_max":[6],"temperature_2m_min":[1],"weather_code":[3],"precipitation_probability_max":[0]}}"#,
            r#"{"current":{"temperature_2m":5},"daily":{"time":[1],"temperature_2m_max":[6],"temperature_2m_min":[1],"weather_code":[3],"precipitation_probability_max":[0]}}"#,
            r#"{"error":true,"reason":"Cannot initialize WeatherVariable from invalid String value"}"#,
            "<html>Bad gateway</html>",
        ];
        let exchanges = bodies.map(|body| Exchange {
            request: "GET /prefix/v1/forecast?*",
            status: 200,
            body,
        });
        exercise(
            &WEATHER,
            &[],
            options,
            &exchanges,
            |_, _| "",
            async |conn| {
                for _ in bodies {
                    let fault = forecast(conn, ("52.52", "13.41"), false, true, "")
                        .await
                        .unwrap_err();
                    assert!(matches!(fault.class, Class::Protocol));
                }
            },
        )
        .await;
    }

    #[test]
    fn checks_coordinates_fixed_origin_and_refresh_floor() {
        assert!(LATITUDE.accepts(&json!("-90")));
        for invalid in ["91", "NaN", "1,2", "inf"] {
            assert!(!LATITUDE.accepts(&json!(invalid)));
        }
        assert!(!WEATHER.fields[0].accepts(&json!("https://example.test")));
        // The location is the tile's; the connection holds only the API.
        assert!(WEATHER.fields.iter().all(|f| f.id != "latitude"));
        assert!(WEATHER.widgets[0].fields.iter().any(|f| f.id == "latitude"));
        assert_eq!(
            WEATHER.widgets[0].refresh(&Values::new(), true).as_secs(),
            900
        );
    }
}
