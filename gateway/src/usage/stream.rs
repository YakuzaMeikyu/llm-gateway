use std::fmt;
use std::pin::Pin;
use std::task::{Context, Poll};

use bytes::Bytes;
use futures_util::stream::Stream;

use super::guard::UsageGuard;
use super::parser::BodyParser;

pub type BoxError = Box<dyn std::error::Error + Send + Sync>;
pub(super) type UpstreamByteStream = Pin<Box<dyn Stream<Item = Result<Bytes, BoxError>> + Send>>;

#[derive(Debug)]
pub struct StreamIdleTimeout;

impl fmt::Display for StreamIdleTimeout {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("upstream stream idle timeout")
    }
}

impl std::error::Error for StreamIdleTimeout {}

pub struct ParsedStream {
    inner: UpstreamByteStream,
    parser: BodyParser,
    guard: UsageGuard,
}

impl ParsedStream {
    pub fn new(inner: UpstreamByteStream, guard: UsageGuard, parser: BodyParser) -> Self {
        Self {
            inner,
            parser,
            guard,
        }
    }
}

impl fmt::Debug for ParsedStream {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ParsedStream").finish_non_exhaustive()
    }
}

impl Stream for ParsedStream {
    type Item = Result<Bytes, BoxError>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.as_mut().get_mut();
        loop {
            match this.inner.as_mut().poll_next(cx) {
                Poll::Pending => return Poll::Pending,
                Poll::Ready(Some(Ok(chunk))) => {
                    if chunk.is_empty() {
                        continue;
                    }
                    this.guard.record_first_byte();
                    this.parser.feed(&chunk, &mut this.guard);
                    return Poll::Ready(Some(Ok(chunk)));
                }
                Poll::Ready(Some(Err(error))) => {
                    let code = if error.downcast_ref::<StreamIdleTimeout>().is_some() {
                        "upstream_stream_timeout"
                    } else {
                        "upstream_stream_error"
                    };
                    this.guard.record_error(code);
                    this.guard.finish_ok();
                    return Poll::Ready(Some(Err(error)));
                }
                Poll::Ready(None) => {
                    this.parser.finish(&mut this.guard);
                    this.guard.finish_ok();
                    return Poll::Ready(None);
                }
            }
        }
    }
}
