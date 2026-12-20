import { useEffect, useState } from "react";
import Snackbar from "@mui/material/Snackbar";
import Alert from "@mui/material/Alert";

// Success messages auto-hide; errors stay until dismissed so they can be read.
// Pass `bottomOffset` (a responsive sx value) to show the toast at the bottom,
// clear of fixed bottom controls; otherwise it shows at the top.
const StevenNotification = ({ message, setMessage, type, bottomOffset }) => {
    const [open, setOpen] = useState(false);
    const isError = type === "error";

    useEffect(() => {
        if (message) setOpen(true);
    }, [message]);

    const handleClose = (_, reason) => {
        if (reason === "clickaway") return;
        setOpen(false);
        setMessage("");
    };

    return (
        <Snackbar
            open={open}
            autoHideDuration={isError ? null : 4000}
            onClose={handleClose}
            anchorOrigin={{ vertical: bottomOffset ? "bottom" : "top", horizontal: "center" }}
            sx={bottomOffset ? { bottom: bottomOffset } : undefined}
        >
            <Alert
                onClose={handleClose}
                severity={isError ? "error" : "success"}
                variant="filled"
                role={isError ? "alert" : "status"}
                sx={{ width: "100%" }}
            >
                {message}
            </Alert>
        </Snackbar>
    );
};

export default StevenNotification;
