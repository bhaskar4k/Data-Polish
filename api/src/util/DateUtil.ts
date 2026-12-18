const MonthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];


/* Formats a date as "dd MMM yyyy HH:mm:ss" in server time, the same format the app shows.
Returns an empty string if the value is not a valid date. */
export function FormatDateTime(Value: Date | string): string {
    const date = new Date(Value);
    if (isNaN(date.getTime())) {
        return "";
    }

    const pad = (part: number) => String(part).padStart(2, "0");
    return `${pad(date.getDate())} ${MonthNames[date.getMonth()]} ${date.getFullYear()} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
