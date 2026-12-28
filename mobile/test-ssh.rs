// Replace only the SSH transport. The gateway and old relay speak their real protocols.
use std::{io, net::TcpStream};

fn main() -> io::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    assert!(args.ends_with(&["-W".into(), "127.0.0.1:18740".into(), "shop".into()]));
    assert!(args.iter().any(|a| a == "StrictHostKeyChecking=yes"));
    let mut socket = TcpStream::connect(std::env::var("SHOP_UPLINK").unwrap())?;
    socket.set_nodelay(true)?;
    let mut input = socket.try_clone()?;
    std::thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut input);
        let _ = input.shutdown(std::net::Shutdown::Write);
    });
    io::copy(&mut socket, &mut io::stdout().lock())?;
    Ok(())
}
