"""Bridge blocking audio work to the browser's server-sent event stream."""

import asyncio
import json
from contextlib import suppress


def format_sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def run_blocking(func, *args):
    # Wait for the worker before deleting its files when a visitor disconnects.
    task = asyncio.create_task(asyncio.to_thread(func, *args))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        await task
        raise


async def with_heartbeats(events):
    iterator = events.__aiter__()
    pending = None
    try:
        while True:
            pending = asyncio.create_task(anext(iterator))
            while True:
                done, _ = await asyncio.wait({pending}, timeout=15)
                if done:
                    break
                yield ": keep-alive\n\n"
            try:
                yield pending.result()
            except StopAsyncIteration:
                break
    finally:
        if pending and not pending.done():
            pending.cancel()
            try:
                await pending
            except (asyncio.CancelledError, StopAsyncIteration):
                pass
        await iterator.aclose()


async def stream_processing(source, processor):
    queue = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def report(stage, message, detail, metadata=None):
        update = {"stage": stage, "message": message, "detail": detail}
        if metadata:
            update["metadata"] = metadata
        loop.call_soon_threadsafe(queue.put_nowait, update)

    worker = asyncio.create_task(run_blocking(processor, source, "auto", report))
    # A final marker wakes the consumer even when the worker fails.
    worker.add_done_callback(lambda _: queue.put_nowait(None))
    try:
        while (update := await queue.get()) is not None:
            yield "progress", update
        yield "complete", await worker
    finally:
        if not worker.done():
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker
