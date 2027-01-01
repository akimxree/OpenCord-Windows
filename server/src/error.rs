use axum::{http::StatusCode, response::{IntoResponse, Response}, Json};
use serde::Serialize;

#[derive(Debug)]
pub enum AppError {
    Unauthorized,
    Forbidden,
    BadRequest,
    NotFound,
    Conflict,
    PayloadTooLarge,
    RequestTimeout,
    TooManyRequests,
    RateLimited(u64),
    Internal,
}

#[derive(Serialize)]
struct ErrorBody { error: &'static str }

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        if let Self::RateLimited(seconds) = self {
            let seconds = seconds.max(1);
            let mut response = (StatusCode::TOO_MANY_REQUESTS, Json(serde_json::json!({"error":"too_many_requests","retryAfterSeconds":seconds}))).into_response();
            if let Ok(value) = axum::http::HeaderValue::from_str(&seconds.to_string()) {
                response.headers_mut().insert(axum::http::header::RETRY_AFTER, value);
            }
            return response;
        }
        let (status, error) = match self {
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "invalid_credentials_or_session"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "forbidden"),
            Self::BadRequest => (StatusCode::BAD_REQUEST, "invalid_request"),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            Self::Conflict => (StatusCode::CONFLICT, "conflict"),
            Self::PayloadTooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "file_too_large"),
            Self::RequestTimeout => (StatusCode::REQUEST_TIMEOUT,"request_timeout"),
            Self::TooManyRequests | Self::RateLimited(_) => (StatusCode::TOO_MANY_REQUESTS, "too_many_requests"),
            Self::Internal => (StatusCode::INTERNAL_SERVER_ERROR, "internal_server_error"),
        };
        (status, Json(ErrorBody { error })).into_response()
    }
}
