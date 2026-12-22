use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Small in-memory sliding-window limiter (single Axum process).
/// Used to slow down login brute force and attachment upload floods.
pub struct RateLimiter {
    limit: usize,
    window: Duration,
    buckets: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl RateLimiter {
    pub fn new(limit: usize, window: Duration) -> Self {
        Self { limit: limit.max(1), window, buckets: Mutex::new(HashMap::new()) }
    }

    /// Records an attempt if the key is still under the limit.
    /// Returns false when the caller should respond with HTTP 429.
    pub fn try_acquire(&self, key: &str) -> bool {
        let now = Instant::now();
        let mut buckets = self.buckets.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if buckets.len() > 1024 {
            buckets.retain(|_, queue| queue.back().is_some_and(|last| now.duration_since(*last) < self.window));
        }
        let queue = buckets.entry(key.to_string()).or_default();
        while queue.front().is_some_and(|first| now.duration_since(*first) >= self.window) {
            queue.pop_front();
        }
        if queue.len() >= self.limit {
            return false;
        }
        queue.push_back(now);
        true
    }

    /// Clears the key after a successful login so a legitimate user is not
    /// penalized for earlier failed attempts.
    pub fn reset(&self, key: &str) {
        self.buckets.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(key);
    }
}

#[cfg(test)]
mod tests {
    use super::RateLimiter;
    use std::time::Duration;

    #[test]
    fn blocks_after_limit_and_resets() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60));
        assert!(limiter.try_acquire("alice"));
        assert!(limiter.try_acquire("alice"));
        assert!(!limiter.try_acquire("alice"));
        assert!(limiter.try_acquire("bob"));
        limiter.reset("alice");
        assert!(limiter.try_acquire("alice"));
    }

    #[test]
    fn window_expires() {
        let limiter = RateLimiter::new(1, Duration::from_millis(25));
        assert!(limiter.try_acquire("alice"));
        assert!(!limiter.try_acquire("alice"));
        std::thread::sleep(Duration::from_millis(40));
        assert!(limiter.try_acquire("alice"));
    }
}
