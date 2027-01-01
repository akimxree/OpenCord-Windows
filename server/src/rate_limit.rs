use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Small in-memory sliding-window limiter (single Axum process).
/// Used to slow down login brute force and attachment upload floods.
pub struct RateLimiter {
    limit: usize,
    window: Duration,
    capacity:usize,
    buckets: Mutex<BucketState>,
}
struct BucketState {entries:HashMap<String,VecDeque<Instant>>,last_prune:Instant}
const MAX_BUCKETS:usize=4096;
const MAX_KEY_BYTES:usize=256;

impl RateLimiter {
    pub fn new(limit: usize, window: Duration) -> Self {
        Self::with_capacity(limit,window,MAX_BUCKETS)
    }
    fn with_capacity(limit:usize,window:Duration,capacity:usize)->Self{
        Self{limit:limit.max(1),window,capacity:capacity.max(1),buckets:Mutex::new(BucketState{entries:HashMap::new(),last_prune:Instant::now()})}
    }

    /// Records an attempt if the key is still under the limit.
    /// Returns false when the caller should respond with HTTP 429.
    pub fn try_acquire(&self, key: &str) -> bool {
        if key.len()>MAX_KEY_BYTES{return false;}
        let now = Instant::now();
        let mut buckets = self.buckets.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // Bound both allocation and sweep cost. Expired entries are reclaimed
        // at most once per second (or the shorter configured window). At the
        // cap, new keys fail closed; existing keys retain their own budgets.
        if buckets.entries.len()>=self.capacity.min(1024) && now.duration_since(buckets.last_prune)>=self.window.min(Duration::from_secs(1)){
            buckets.entries.retain(|_,queue|queue.back().is_some_and(|last|now.duration_since(*last)<self.window));
            buckets.last_prune=now;
        }
        if !buckets.entries.contains_key(key)&&buckets.entries.len()>=self.capacity{return false;}
        let queue = buckets.entries.entry(key.to_string()).or_default();
        while queue.front().is_some_and(|first| now.duration_since(*first) >= self.window) {
            queue.pop_front();
        }
        if queue.len() >= self.limit {
            return false;
        }
        queue.push_back(now);
        true
    }

    /// Seconds until another attempt is allowed, rounded up.
    pub fn retry_after_seconds(&self, key: &str) -> u64 {
        let now = Instant::now();
        let buckets = self.buckets.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let Some(queue) = buckets.entries.get(key) else { return 1; };
        let Some(oldest) = queue.front() else { return 1; };
        let remaining = self.window.saturating_sub(now.saturating_duration_since(*oldest));
        remaining.as_secs().saturating_add(u64::from(remaining.subsec_nanos() > 0)).max(1)
    }

    /// Clears the key after a successful login so a legitimate user is not
    /// penalized for earlier failed attempts.
    pub fn reset(&self, key: &str) {
        self.buckets.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).entries.remove(key);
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
        assert!((1..=60).contains(&limiter.retry_after_seconds("alice")));
        assert!(limiter.try_acquire("bob"));
        limiter.reset("alice");
        assert!(limiter.try_acquire("alice"));
    }

    #[test]
    fn bounded_new_keys_do_not_disturb_known_buckets(){
        let limiter=RateLimiter::with_capacity(2,Duration::from_secs(60),2);
        assert!(limiter.try_acquire("alice"));assert!(limiter.try_acquire("bob"));
        assert!(!limiter.try_acquire("new"));assert!(limiter.try_acquire("alice"));assert!(!limiter.try_acquire("alice"));
        assert!(!limiter.try_acquire(&"x".repeat(257)));limiter.reset("bob");assert!(limiter.try_acquire("new"));
    }
    #[test]
    fn expiry_reclaims_capped_buckets(){let limiter=RateLimiter::with_capacity(1,Duration::from_millis(25),1);assert!(limiter.try_acquire("old"));assert!(!limiter.try_acquire("new"));std::thread::sleep(Duration::from_millis(40));assert!(limiter.try_acquire("new"));}
    #[test]
    fn window_expires() {
        let limiter = RateLimiter::new(1, Duration::from_millis(25));
        assert!(limiter.try_acquire("alice"));
        assert!(!limiter.try_acquire("alice"));
        std::thread::sleep(Duration::from_millis(40));
        assert!(limiter.try_acquire("alice"));
    }
}
