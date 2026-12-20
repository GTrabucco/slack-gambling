import { useState, useEffect } from "react";
import AppBar from "@mui/material/AppBar";
import Badge from "@mui/material/Badge";
import Toolbar from "@mui/material/Toolbar";
import Drawer from "@mui/material/Drawer";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import Box from "@mui/material/Box";
import Collapse from "@mui/material/Collapse";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import Divider from "@mui/material/Divider";
import { Link as RouterLink, useNavigate, useLocation } from "react-router";
import Button from "@mui/material/Button";
import { LogoutButton } from "../Common/logout.button";
import { useAuth0 } from "@auth0/auth0-react";
import {
    BsClockHistory, BsBug, BsCalculator, BsCardChecklist, BsList,
    BsPersonCircle, BsHouseDoor, BsTerminal, BsController, BsCardList,
    BsPeopleFill, BsChevronDown, BsChevronRight, BsShieldLock, BsMegaphone,
    BsToggles, BsGem, BsHeartFill, BsBook
} from "react-icons/bs";
import { IoLogOutOutline, IoPodiumOutline } from "react-icons/io5";
import { ImStatsDots } from "react-icons/im";
import { GiRunningNinja } from "react-icons/gi";
import StevenButton from "../Common/StevenButton";
import apiClient from "../../services/apiClient";
import { colors } from "../../theme";
import "./style.css";

const ADMIN_PATHS = [
    "/calculatescoring", "/viewReports", "/viewlogs",
    "/managegames", "/managepicks", "/manageaccounts", "/managedonorperks", "/jobrunner", "/manageteamids", "/manageteamrecords",
    "/broadcasttext", "/managecronjobs",
];

const StevenNavbar = () => {
    const { user } = useAuth0();
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [showRules, setShowRules] = useState(false);
    const [adminOpen, setAdminOpen] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();

    const CTF_DONATION_URL = "https://join.ctf.org/fundraiser/7629640?is_new=true";

    const isAdmin = user.email.toLowerCase() === "giulian.trabucco@gmail.com";
    const [issueCount, setIssueCount] = useState(0);
    const [unreadLogCount, setUnreadLogCount] = useState(0);

    useEffect(() => {
        if (!isAdmin) return;
        Promise.all([
            apiClient.get("/api/reports/count"),
            apiClient.get("/api/cron-logs/unread-errors/count"),
        ]).then(([issueRes, logRes]) => {
            setIssueCount(issueRes.data?.count || 0);
            setUnreadLogCount(logRes.data?.count || 0);
        }).catch(() => {});
    }, [isAdmin]);

    const handleNavigate = (path) => {
        navigate(path);
        setDrawerOpen(false);
    };

    const regularLinks = [
        { path: "/dashboard", label: "Home", icon: <BsHouseDoor /> },
        { path: "/standings", label: "Standings", icon: <IoPodiumOutline /> },
        { path: "/pickhistory", label: "History", icon: <BsClockHistory /> },
        { path: "/advancedStats", label: "Advanced Stats", icon: <ImStatsDots /> },
        { path: "/reportissue", label: "Report Issue", icon: <BsBug /> },
        { path: "/account", label: "Account", icon: <BsPersonCircle /> },
    ];

    const adminLinks = [
        { path: "/calculatescoring", label: "Calculate Scoring", icon: <BsCalculator /> },
        { path: "/viewReports", label: "Issues", icon: <BsCardChecklist />, badge: issueCount },
        { path: "/viewlogs", label: "Logs", icon: <BsTerminal />, badge: unreadLogCount },
        { path: "/managegames", label: "Manage Games", icon: <BsController /> },
        { path: "/managepicks", label: "Manage Picks", icon: <BsCardList /> },
        { path: "/manageaccounts", label: "Manage Accounts", icon: <BsPeopleFill /> },
        { path: "/managedonorperks", label: "Manage Donor Perks", icon: <BsGem /> },
        { path: "/manageteamids", label: "Team IDs", icon: <BsCardList /> },
        { path: "/manageteamrecords", label: "Team Records", icon: <BsCardList /> },
        { path: "/broadcasttext", label: "Broadcast Text", icon: <BsMegaphone /> },
        { path: "/jobrunner", label: "Job Runner", icon: <GiRunningNinja /> },
        { path: "/managecronjobs", label: "Manage Cron Jobs", icon: <BsToggles /> },
    ];

    // Shown inline in the header on desktop (phones use the bottom tab bar).
    const primaryLinks = [
        { path: "/dashboard", label: "Home" },
        { path: "/standings", label: "Standings" },
        { path: "/pickhistory", label: "History" },
        { path: "/advancedStats", label: "Stats" },
    ];

    const openDonate = () => window.open(CTF_DONATION_URL, "_blank", "noopener,noreferrer");

    const isAdminActive = ADMIN_PATHS.includes(location.pathname);

    const navItemSx = (isActive) => ({
        "&.Mui-selected": {
            backgroundColor: "rgba(144, 202, 249, 0.12)",
            borderLeft: `3px solid ${colors.primary}`,
            "& .MuiListItemText-primary": { color: colors.primary, fontWeight: 700 },
            "& .MuiListItemIcon-root": { color: colors.primary },
        },
        "&.Mui-selected:hover": { backgroundColor: "rgba(144, 202, 249, 0.2)" },
    });

    return (
        <>
            <Dialog open={showRules} onClose={() => setShowRules(false)} maxWidth="sm" fullWidth>
                <DialogTitle>Slack Gambling Rules</DialogTitle>
                <DialogContent dividers>
                    {[
                        <><b>1.</b> Games for the full week are posted every <b>Tuesday</b>. Lines update daily. Your locked-in pick value never changes even if the line moves.</>,
                        <><b>2.</b> Each week, pick one <b>Favorite</b>, one <b>Underdog</b>, one <b>Over</b>, one <b>Under</b>, and one pick (spread or total) on the <b>Game of the Week</b>.</>,
                        <><b>3.</b> Picks can be changed any time before the game kicks off. Once the game starts, your pick is locked.</>,
                        <><b>4.</b> <b>Scoring:</b> +1 correct, -1 incorrect, 0 push. Missing a pick type counts as -1.</>,
                        <><b>5.</b> Go <b>5/5</b> in a week (Favorite, Underdog, Over, Under, and Game of the Week) to earn a share of the <b>Perfect Week Pool</b>, paid out at season's end.</>,
                        <><b>6.</b> Set up text reminders and your display name on the <b>Account</b> page.</>,
                        <><b>7.</b> Questions or problems? Use the <b>Report Issue</b> page.</>,
                    ].map((rule, i) => (
                        <Typography key={i} gutterBottom>{rule}</Typography>
                    ))}
                </DialogContent>
                <DialogActions>
                    <StevenButton onClick={() => setShowRules(false)}>Close</StevenButton>
                </DialogActions>
            </Dialog>

            {/* Fill the area under the phone's status bar with the header color,
                so the browser doesn't blur page content up there. */}
            <AppBar position="static" color="default" elevation={1} sx={{ pt: "env(safe-area-inset-top)" }}>
                <Toolbar sx={{ gap: 1 }}>
                    <IconButton
                        aria-label="Toggle navigation menu"
                        onClick={() => setDrawerOpen(true)}
                        edge="start"
                    >
                        <Badge badgeContent={isAdmin ? issueCount + unreadLogCount : 0} color="error" max={99}>
                            <BsList size={26} />
                        </Badge>
                    </IconButton>
                    <Box
                        component={RouterLink}
                        to="/dashboard"
                        sx={{
                            display: "flex", alignItems: "center", gap: 1, textDecoration: "none", color: "inherit", minWidth: 0, borderRadius: 1,
                            "&:focus-visible": { outline: `2px solid ${colors.primary}`, outlineOffset: 2 },
                        }}
                    >
                        <img alt="" width="45" height="45" src="/stevenlogo.png" />
                        <Typography component="span" sx={{ fontWeight: 400, fontSize: 18, whiteSpace: "nowrap" }}>Slack Gambling</Typography>
                    </Box>
                    <Box component="nav" aria-label="Main" sx={{ display: { xs: "none", md: "flex" }, gap: 0.5, ml: 3 }}>
                        {primaryLinks.map((link) => {
                            const active = location.pathname === link.path;
                            return (
                                <Button
                                    key={link.path}
                                    component={RouterLink}
                                    to={link.path}
                                    aria-current={active ? "page" : undefined}
                                    sx={{
                                        textTransform: "none",
                                        fontSize: 15,
                                        fontWeight: active ? 700 : 500,
                                        color: active ? colors.primary : "text.secondary",
                                        "&:hover": { color: "text.primary" },
                                    }}
                                >
                                    {link.label}
                                </Button>
                            );
                        })}
                    </Box>
                    <Box sx={{ flexGrow: 1 }} />
                    {/* On phones these live in the drawer, keeping the header uncluttered. */}
                    <StevenButton
                        onClick={openDonate}
                        variant="outlined"
                        size="small"
                        startIcon={<BsHeartFill />}
                        sx={{ display: { xs: "none", sm: "inline-flex" }, color: colors.donate, borderColor: colors.donate, "&:hover": { borderColor: colors.donateHover, color: colors.donateHover } }}
                    >
                        Donate to CTF
                    </StevenButton>
                    <StevenButton
                        onClick={() => setShowRules(true)}
                        variant="outlined"
                        size="small"
                        sx={{ display: { xs: "none", sm: "inline-flex" }, color: "text.primary", borderColor: "rgba(255,255,255,0.3)", "&:hover": { borderColor: "rgba(255,255,255,0.6)", backgroundColor: "rgba(255,255,255,0.04)" } }}
                    >
                        Rules
                    </StevenButton>
                </Toolbar>
            </AppBar>

            <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
                <Box sx={{ width: 210 }} role="presentation">
                    <List>
                        {regularLinks.map((link) => {
                            const isActive = location.pathname === link.path;
                            return (
                                <ListItem key={link.path} disablePadding>
                                    <ListItemButton onClick={() => handleNavigate(link.path)} selected={isActive} sx={navItemSx(isActive)}>
                                        <ListItemIcon sx={{ minWidth: 36, fontSize: 18 }}>{link.icon}</ListItemIcon>
                                        <ListItemText primary={link.label} primaryTypographyProps={{ fontWeight: 500, fontSize: 15 }} />
                                    </ListItemButton>
                                </ListItem>
                            );
                        })}

                        {isAdmin && (
                            <>
                                <Divider />
                                <ListItem disablePadding>
                                    <ListItemButton
                                        onClick={() => setAdminOpen((o) => !o)}
                                        selected={isAdminActive && !adminOpen}
                                        sx={{
                                            ...navItemSx(isAdminActive),
                                            ...(isAdminActive ? { borderLeft: `3px solid ${colors.primary}` } : {}),
                                        }}
                                    >
                                        <ListItemIcon sx={{ minWidth: 36, fontSize: 18, color: isAdminActive ? colors.primary : "inherit" }}>
                                            <Badge badgeContent={issueCount + unreadLogCount} color="error" max={99}>
                                                <BsShieldLock />
                                            </Badge>
                                        </ListItemIcon>
                                        <ListItemText primary="Admin" primaryTypographyProps={{ fontWeight: 600, fontSize: 15, color: isAdminActive ? colors.primary : "inherit" }} />
                                        <Box sx={{ fontSize: 13, color: "text.secondary" }}>
                                            {adminOpen ? <BsChevronDown /> : <BsChevronRight />}
                                        </Box>
                                    </ListItemButton>
                                </ListItem>
                                <Collapse in={adminOpen} timeout="auto" unmountOnExit>
                                    <List disablePadding>
                                        {adminLinks.map((link) => {
                                            const isActive = location.pathname === link.path;
                                            return (
                                                <ListItem key={link.path} disablePadding>
                                                    <ListItemButton onClick={() => handleNavigate(link.path)} selected={isActive} sx={{ pl: 4, ...navItemSx(isActive) }}>
                                                        <ListItemIcon sx={{ minWidth: 36, fontSize: 16 }}>
                                                            <Badge badgeContent={link.badge || 0} color="error" max={99}>
                                                                {link.icon}
                                                            </Badge>
                                                        </ListItemIcon>
                                                        <ListItemText primary={link.label} primaryTypographyProps={{ fontWeight: 500, fontSize: 14 }} />
                                                    </ListItemButton>
                                                </ListItem>
                                            );
                                        })}
                                    </List>
                                </Collapse>
                            </>
                        )}

                        <Divider sx={{ display: { xs: "block", sm: "none" } }} />
                        <ListItem disablePadding sx={{ display: { xs: "flex", sm: "none" } }}>
                            <ListItemButton onClick={() => { setDrawerOpen(false); setShowRules(true); }}>
                                <ListItemIcon sx={{ minWidth: 36, fontSize: 18 }}><BsBook /></ListItemIcon>
                                <ListItemText primary="Rules" primaryTypographyProps={{ fontWeight: 500, fontSize: 15 }} />
                            </ListItemButton>
                        </ListItem>
                        <ListItem disablePadding sx={{ display: { xs: "flex", sm: "none" } }}>
                            <ListItemButton onClick={() => { setDrawerOpen(false); openDonate(); }}>
                                <ListItemIcon sx={{ minWidth: 36, fontSize: 18, color: colors.donate }}><BsHeartFill /></ListItemIcon>
                                <ListItemText primary="Donate to CTF" primaryTypographyProps={{ fontWeight: 500, fontSize: 15, color: colors.donate }} />
                            </ListItemButton>
                        </ListItem>

                        <Divider />
                        <ListItem disablePadding>
                            <ListItemButton>
                                <ListItemIcon sx={{ minWidth: 36, fontSize: 18 }}><IoLogOutOutline /></ListItemIcon>
                                <ListItemText primary={<LogoutButton />} />
                            </ListItemButton>
                        </ListItem>
                    </List>
                </Box>
            </Drawer>
        </>
    );
};

export default StevenNavbar;
