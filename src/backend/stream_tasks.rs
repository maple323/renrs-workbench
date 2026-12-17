//! Only active streams need a native cancellation handle.
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

// Native streams use one dedicated worker each. Limit active streams per view.
const MAX_STREAMS: usize = 8;

#[derive(Clone, Default)]
pub(super) struct Streams(Arc<Mutex<HashMap<u64, Arc<AtomicBool>>>>);

pub(super) struct StreamTask {
    id: u64,
    streams: Streams,
    cancelled: Arc<AtomicBool>,
}

impl Streams {
    pub(super) fn try_start(&self, id: u64) -> Option<StreamTask> {
        let mut tasks = self.0.lock().unwrap();
        if tasks.len() >= MAX_STREAMS && !tasks.contains_key(&id) {
            return None;
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        // A WebView reload may recycle a request id before an old worker exits.
        if let Some(old) = tasks.insert(id, cancelled.clone()) {
            old.store(true, Ordering::Relaxed);
        }
        Some(StreamTask {
            id,
            streams: self.clone(),
            cancelled,
        })
    }

    pub(super) fn cancel(&self, id: u64) {
        if let Some(task) = self.0.lock().unwrap().remove(&id) {
            task.store(true, Ordering::Relaxed);
        }
    }
}

impl StreamTask {
    pub(super) fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

// Covers normal completion, rejected event sends and early worker returns.
impl Drop for StreamTask {
    fn drop(&mut self) {
        let mut tasks = self.streams.0.lock().unwrap();
        if tasks
            .get(&self.id)
            .is_some_and(|current| Arc::ptr_eq(current, &self.cancelled))
        {
            tasks.remove(&self.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finishing_or_abandoning_streams_releases_handles() {
        let streams = Streams::default();
        for id in 0..1000 {
            let task = streams.try_start(id).unwrap();
            assert!(!task.cancelled());
        }
        assert!(streams.0.lock().unwrap().is_empty());
    }
    #[test]
    fn a_busy_view_rejects_excess_streams_and_recovers_slots() {
        let streams = Streams::default();
        let active: Vec<_> = (0..MAX_STREAMS as u64)
            .map(|id| streams.try_start(id).unwrap())
            .collect();
        assert!(streams.try_start(42).is_none());
        let replacement = streams.try_start(0).unwrap();
        assert!(active[0].cancelled());
        assert!(!replacement.cancelled());
        streams.cancel(1);
        assert!(streams.try_start(42).is_some());
        drop(active);
        assert_eq!(streams.0.lock().unwrap().len(), 1);
    }

    #[test]
    fn cancellation_and_late_drop_cannot_remove_replacement() {
        let streams = Streams::default();
        let first = streams.try_start(1).unwrap();
        let second = streams.try_start(1).unwrap();
        assert!(first.cancelled());
        drop(first);
        assert!(!second.cancelled());
        streams.cancel(1);
        streams.cancel(1);
        assert!(second.cancelled());
        let third = streams.try_start(1).unwrap();
        drop(second);
        streams.cancel(1);
        assert!(third.cancelled());
        assert!(streams.0.lock().unwrap().is_empty());
    }
}
