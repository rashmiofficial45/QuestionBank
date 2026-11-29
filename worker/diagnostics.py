"""Worker diagnostics safe to display to editors."""
import errno

from psycopg import Error as DatabaseError


class DocumentError(ValueError):
    """An actionable message written by the parser for the editor."""


def failure_reason(error):
    if isinstance(error, DocumentError):
        return str(error)
    if isinstance(error, FileNotFoundError):
        return "A required file is missing from worker storage."
    if isinstance(error, PermissionError):
        return "The worker does not have permission to read or write the import files."
    if isinstance(error, OSError) and error.errno == errno.ENOSPC:
        return "Worker storage is full."
    if isinstance(error, DatabaseError):
        return f"Database operation failed ({error.sqlstate or type(error).__name__})."
    return f"Unexpected worker error ({type(error).__name__})."
